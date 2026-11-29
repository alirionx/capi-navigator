import { compareVersions } from '../catalog/prerequisites.js';
import { airGapNodeSetup, artifactTag, containerdHostsFiles, nodePreparation } from './air-gap.js';
import { kubeVipDaemonSet } from './kube-vip.js';
import {
  EXCLUDE_FROM_EXTERNAL_LB_LABEL,
  type BootstrapFlavorPlugin,
  type InfraTransformPlugin,
} from './plugins.js';
import type { ClusterSpec, MachineGroup, NodeCustomization } from './spec.js';
import { compact } from './util.js';
import { VERSIONS } from '../versions.generated.js';

/**
 * k0s via k0smotron v2.3 (controlplane/bootstrap.cluster.x-k8s.io/v1beta2), control plane on
 * regular machines. Field names verified against the CRDs of the v2.3.0 and v2.3.1 releases
 * (control-plane-components.yaml, bootstrap-components.yaml) and the k0s configuration reference.
 *
 * - `updateStrategy: Recreate`: every control plane change, version upgrades included, replaces the
 *   machines one at a time, as with RKE2 and kubeadm (ADR-0013, update 2026-10-28).
 * - Control plane nodes run with `--enable-worker` and keep the control plane taint, so they are
 *   nodes like with RKE2 (CCM/CSI controllers schedule there); all-in-one drops the taint.
 * - k0smotron's ProviderID controller sets the node's providerID from the Machine, so no instance
 *   data templating is needed; node names are the system hostnames.
 * - Kubelet root dir /var/lib/kubelet keeps the CSI charts' defaults working.
 * - Calico with VXLAN: kube-router routes pod IPs between nodes, which OpenStack port security and
 *   the AWS source/destination check drop.
 */
export const K0S_CONTROL_PLANE_API = 'controlplane.cluster.x-k8s.io/v1beta2';
export const K0S_BOOTSTRAP_API = 'bootstrap.cluster.x-k8s.io/v1beta2';

const KUBELET_ROOT_DIR = '--kubelet-root-dir=/var/lib/kubelet';
/** k0s applies the manifests below this directory through its manifest deployer (FP31-F-07). */
export const K0S_KUBE_VIP_PATH = '/var/lib/k0s/manifests/kube-vip/kube-vip.yaml';
/** The controller's admin kubeconfig, pointing to localhost. */
const K0S_ADMIN_KUBECONFIG = '/var/lib/k0s/pki/admin.conf';

/**
 * FP9-F-04: kubelet with an external cloud provider when the CCM is rolled out; FP31-F-11: with
 * the node's address where the CCM takes it from the kubelet (k0s does not set --node-ip). The
 * bootstrap provider runs the install command through the shell, which expands $(…).
 */
function cloudProviderArgs(spec: ClusterSpec, infra: InfraTransformPlugin): string[] {
  if (!spec.addons.cloudControllerManager) return [];
  const address = infra.nodeAddressCommand?.(spec.infrastructure as never);
  return [
    '--enable-cloud-provider',
    ...(address ? [`--kubelet-extra-args=--node-ip=$(${address})`] : []),
  ];
}
/** Extra SSH keys (spec.sshPublicKeys) for the image's default user (uid 1000). */
const SSH_KEYS_FILE = '/etc/capi-navigator/ssh_authorized_keys';
const SSH_KEYS_COMMAND = `u=$(getent passwd 1000 | cut -d: -f1); if [ -n "$u" ]; then h=$(getent passwd "$u" | cut -d: -f6); install -d -m 0700 -o "$u" -g "$u" "$h/.ssh"; cat ${SSH_KEYS_FILE} >> "$h/.ssh/authorized_keys"; chown "$u:$u" "$h/.ssh/authorized_keys"; chmod 0600 "$h/.ssh/authorized_keys"; fi`;

/**
 * FP29-F-14: k0s's containerd imports drop-ins from /etc/k0s/containerd.d; this one points the CRI
 * registry configuration to one hosts.toml per upstream registry. k0s 1.36 ships containerd 2,
 * whose pre-flight check rejects the version 2 format (k0s docs, runtime.md; seen live).
 */
const K0S_CONTAINERD_HOSTS_DIR = '/etc/k0s/containerd.d/certs.d';
export function k0sCriRegistry(version: string) {
  const plugin =
    compareVersions(version, 'v1.36.0') >= 0
      ? 'version = 3\n\n[plugins."io.containerd.cri.v1.images".registry]'
      : 'version = 2\n\n[plugins."io.containerd.grpc.v1.cri".registry]';
  return {
    path: '/etc/k0s/containerd.d/cri-registry.toml',
    content: `${plugin}\nconfig_path = "${K0S_CONTAINERD_HOSTS_DIR}"\n`,
    permissions: '0644',
  };
}

/**
 * files, pre/post commands and SSH keys of one group (FP9-F-03); for air-gapped clusters the
 * download of the version's binary and the registry mirrors first (FP-29).
 */
function customizationFields(
  spec: ClusterSpec,
  infra: InfraTransformPlugin,
  group: MachineGroup,
  version: string,
) {
  const c: NodeCustomization = group.customization ?? {
    files: [],
    preCommands: [],
    postCommands: [],
  };
  const ssh = spec.sshPublicKeys;
  const airGap = airGapNodeSetup(spec, k0sPlugin, version);
  return compact({
    files: [
      ...airGap.files,
      ...(spec.airGapped
        ? [
            k0sCriRegistry(version),
            ...containerdHostsFiles(spec.airGapped.registry, K0S_CONTAINERD_HOSTS_DIR),
          ]
        : []),
      ...c.files.map((f) =>
        compact({
          path: f.path,
          content: f.content,
          contentFrom: f.contentFromSecret
            ? { secretRef: { name: f.contentFromSecret.name, key: f.contentFromSecret.key } }
            : undefined,
          // Without a mode k0smotron writes `permissions: ''`; cloud-init then ends "degraded",
          // which CAPMOX reports as failed provisioning (FP-29 node spike).
          permissions: f.permissions ?? '0644',
          owner: f.owner,
        }),
      ),
      ...(ssh.length
        ? [{ path: SSH_KEYS_FILE, content: `${ssh.join('\n')}\n`, permissions: '0600' }]
        : []),
    ],
    preK0sCommands: [
      ...nodePreparation(spec, infra),
      ...airGap.commands,
      ...(ssh.length ? [SSH_KEYS_COMMAND] : []),
      ...c.preCommands,
    ],
    postK0sCommands: c.postCommands,
    // FP29-F-14: the binary is in place; no download from get.k0sproject.io.
    preInstalledK0s: spec.airGapped ? true : undefined,
  });
}

/** k0s ClusterConfig; k0smotron fills in the API address from the Cluster's endpoint. */
function clusterConfig(spec: ClusterSpec, vip?: string) {
  return {
    apiVersion: 'k0s.k0sproject.io/v1beta1',
    kind: 'ClusterConfig',
    metadata: { name: 'k0s' },
    spec: {
      // Unauthenticated /healthz for the load balancer health checks (k0smotron docs).
      api: compact({ extraArgs: { 'anonymous-auth': 'true' }, sans: vip ? [vip] : undefined }),
      network: {
        provider: 'calico',
        calico: { mode: 'vxlan' },
        podCIDR: spec.kubernetes.podCidr,
        serviceCIDR: spec.kubernetes.serviceCidr,
      },
      telemetry: { enabled: false },
    },
  };
}

/** FP-24, ADR-0034: requests per replica, no limits (idle use measured at about 55m/420Mi and 15m/45Mi). */
export const HOSTED_CONTROLLER_REQUESTS = { cpu: '100m', memory: '512Mi' };
export const HOSTED_ETCD_REQUESTS = { cpu: '50m', memory: '128Mi' };
export const HOSTED_CONTROL_PLANE_KIND = 'K0smotronControlPlane';

/**
 * FP24-F-14, ADR-0037: the images of a hosted control plane, pinned instead of left to the
 * k0smotron CRD defaults (v2.3.1), so the YAML and the image list of an air-gapped host do not depend
 * on the installed k0smotron. k0smotron appends the tag to `image` itself.
 */
export const HOSTED_K0S_IMAGE = 'quay.io/k0sproject/k0s';
const etcd = VERSIONS.images['k0smotron-etcd'];
export const HOSTED_ETCD_IMAGE = `${etcd.source.registry}/${etcd.source.package}:${etcd.version}`;

/** The k0s image k0smotron runs for a version (GetImage in v2.3.1: `+k0s.` becomes `-k0s.`). */
export function hostedK0sImage(version: string): string {
  const tag = version.replace('+k0s.', '-k0s.');
  return `${HOSTED_K0S_IMAGE}:${tag.includes('-k0s.') ? tag : `${tag}-k0s.0`}`;
}

/**
 * One pod of a component per host node (ADR-0034): k0smotron sets only preferred anti-affinity, and
 * two of three etcd pods shared a node in the spike. Tainted (cordoned, control plane) nodes do not
 * count as places.
 */
function spreadPerNode(cluster: string, component: 'cluster' | 'etcd') {
  return {
    maxSkew: 1,
    topologyKey: 'kubernetes.io/hostname',
    whenUnsatisfiable: 'DoNotSchedule',
    nodeTaintsPolicy: 'Honor',
    labelSelector: { matchLabels: { app: 'k0smotron', cluster, component } },
  };
}

/**
 * FP24-F-04: the control plane as k0smotron pods in the host cluster (k0smotron v2.3.1,
 * controlplane.cluster.x-k8s.io/v1beta2 K0smotronControlPlane; field names verified against the
 * CRD, `patches` against the source: matched by kind and the app.kubernetes.io/component label).
 */
function hostedControlPlane(
  spec: ClusterSpec,
  infra: InfraTransformPlugin,
  labels: Record<string, string>,
) {
  const hosted = spec.topology.hosted!;
  // FP24-F-06: a fixed address where the host's load balancer needs one (Proxmox VE).
  const endpoint = infra.hosted?.endpoint?.(spec.infrastructure as never);
  return {
    apiVersion: K0S_CONTROL_PLANE_API,
    kind: HOSTED_CONTROL_PLANE_KIND,
    metadata: { name: `${spec.name}-control-plane`, namespace: spec.namespace, labels },
    spec: compact({
      version: spec.kubernetes.version,
      replicas: spec.topology.controlPlane.replicas,
      image: HOSTED_K0S_IMAGE,
      externalAddress: endpoint?.externalAddress,
      // ADR-0034: the host's Cluster API admin kubeconfig, in the tenant's namespace.
      remoteHostCluster: {
        kubeconfigRef: {
          name: `${hosted.host}-kubeconfig`,
          namespace: spec.namespace,
          key: 'value',
        },
      },
      service: { type: 'LoadBalancer', apiPort: 6443, konnectivityPort: 8132 },
      storage: {
        type: 'etcd',
        etcd: {
          image: HOSTED_ETCD_IMAGE,
          autoDeletePVCs: true,
          persistence: { size: `${hosted.etcdVolumeGiB}Gi` },
          resources: { requests: HOSTED_ETCD_REQUESTS },
        },
      },
      resources: { requests: HOSTED_CONTROLLER_REQUESTS },
      controlPlaneFlags: spec.addons.cloudControllerManager
        ? ['--enable-cloud-provider=true']
        : undefined,
      topologySpreadConstraints: [spreadPerNode(spec.name, 'cluster')],
      patches: [
        {
          target: { kind: 'StatefulSet', component: 'etcd' },
          patch: {
            type: 'strategic',
            content: JSON.stringify({
              spec: {
                template: {
                  spec: { topologySpreadConstraints: [spreadPerNode(spec.name, 'etcd')] },
                },
              },
            }),
          },
        },
        ...(endpoint
          ? [
              {
                target: { kind: 'Service', component: 'control-plane' },
                patch: {
                  type: 'merge',
                  content: JSON.stringify({
                    metadata: { annotations: endpoint.serviceAnnotations },
                  }),
                },
              },
            ]
          : []),
      ],
      k0sConfig: clusterConfig(spec),
    }),
  };
}

const sortedLabels = (labels: Record<string, string>) =>
  Object.entries(labels)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join(',');

export const k0sPlugin: BootstrapFlavorPlugin = {
  flavor: 'k0s',
  cni: 'calico',
  displayName: 'k0s',
  customizationFields: { preCommands: 'preK0sCommands', postCommands: 'postK0sCommands' },
  // FP29-F-12: the static k0s binary of the release, where k0smotron installs it (k0sInstallDir).
  airGap: {
    artifact: (version) => ({
      name: 'k0s-amd64',
      tag: artifactTag(version),
      files: [
        {
          name: 'k0s',
          url: `https://github.com/k0sproject/k0s/releases/download/${encodeURIComponent(version)}/k0s-${encodeURIComponent(version)}-amd64`,
          target: '/usr/local/bin/k0s',
          mode: '0755',
        },
      ],
    }),
  },
  // The k0s kubelet reports "v1.35.8+k0s" for k0s "v1.35.8+k0s.1" (seen live with CAPI v1.14.3).
  machineVersion: (version) => version.replace(/(\+k0s)\.\d+$/, '$1'),
  // ADR-0013: k0smotron before v2.3.0 removes all old control plane machines (and their etcd
  // members) right after the first replacement is ready, so etcd loses quorum. v2.3.0 waits for
  // draining machines; with three or five nodes it still deletes the old ones within a minute
  // (etcd on one member for about two minutes, measured live). v2.3.1 (#1705) replaces one node at
  // a time, measured live with three nodes (ADR-0013, update 2026-10-31).
  controlPlaneUpdates: {
    // FP26-F-03, measured live (3 → 1 on Google Cloud): k0smotron removes the etcd members one
    // after another, so quorum holds, but starts deleting the next node before the previous one is
    // gone; the API was unreachable through the load balancer several times for 5 to 25 seconds.
    scaleDownWarning:
      'k0smotron removes the control plane nodes in quick succession: etcd keeps its quorum, but the API can be unreachable for up to half a minute at a time while the nodes leave.',
    replacementBlocked:
      'k0smotron before v2.3.0 cannot replace k0s control plane machines safely: it removes all old machines and their etcd members before the replacements are ready, and etcd loses quorum (ADR-0013). Upgrade the k0smotron providers to v2.3.0 or later on the Providers page.',
    replacementFixedIn: { provider: 'k0smotron-control-plane', version: 'v2.3.0' },
  },
  // k0s HA docs: the load balancer forwards the API, Konnectivity and the controller join API.
  network: {
    controlPlanePorts: [
      { port: 8132, description: 'k0s Konnectivity', viaLoadBalancer: true },
      { port: 9443, description: 'k0s controller join API', viaLoadBalancer: true },
    ],
    nodeTraffic: [
      { protocol: 'udp', fromPort: 4789, toPort: 4789, description: 'Calico VXLAN' },
      { protocol: 'tcp', fromPort: 10250, toPort: 10250, description: 'Kubelet API' },
    ],
  },

  bootstrapTemplate: {
    apiVersion: K0S_BOOTSTRAP_API,
    apiGroup: 'bootstrap.cluster.x-k8s.io',
    kind: 'K0sWorkerConfigTemplate',
  },

  controlPlaneResource: {
    group: 'controlplane.cluster.x-k8s.io',
    version: 'v1beta2',
    kind: 'K0sControlPlane',
    plural: 'k0scontrolplanes',
  },

  // k0smotron v2.3.1 re-applies a worker's data Secret server-side without force; after a
  // restore by clusterctl that conflicts with the field manager "clusterctl" and the machine stays
  // not ready (FP-39 live test on Proxmox VE). Left out of the backup, it is simply written again.
  regeneratedBootstrapData: ['K0sWorkerConfig'],
  bootstrapResources: {
    group: 'bootstrap.cluster.x-k8s.io',
    version: 'v1beta2',
    templateKind: 'K0sWorkerConfigTemplate',
    templatePlural: 'k0sworkerconfigtemplates',
    configKind: 'K0sWorkerConfig',
    configPlural: 'k0sworkerconfigs',
  },

  controlPlaneRef: (spec) => ({
    apiGroup: 'controlplane.cluster.x-k8s.io',
    kind: spec.topology.mode === 'hosted' ? HOSTED_CONTROL_PLANE_KIND : 'K0sControlPlane',
    name: `${spec.name}-control-plane`,
  }),

  hosted: {
    controlPlaneResource: {
      group: 'controlplane.cluster.x-k8s.io',
      version: 'v1beta2',
      kind: HOSTED_CONTROL_PLANE_KIND,
      plural: 'k0smotroncontrolplanes',
    },
    controlPlane: ({ spec, infra, labels }) => hostedControlPlane(spec, infra, labels),
  },

  controlPlane({ spec, infra, machineTemplate, labels }) {
    const cp = spec.topology.controlPlane;
    const vip = infra.apiVip?.(spec.infrastructure);
    const custom = customizationFields(spec, infra, cp, spec.kubernetes.version) as {
      files?: unknown[];
    };
    return {
      apiVersion: K0S_CONTROL_PLANE_API,
      kind: 'K0sControlPlane',
      metadata: { name: `${spec.name}-control-plane`, namespace: spec.namespace, labels },
      spec: {
        version: spec.kubernetes.version,
        replicas: cp.replicas,
        // ADR-0013: replace machines like every other distribution (hard rule 5); InPlace would
        // download the new binary via autopilot, which air-gapped nodes cannot (FP29-F-16).
        updateStrategy: 'Recreate',
        machineTemplate: {
          // k0smotron v2.2.0 reads this deprecated reference with apiVersion.
          infrastructureRef: {
            apiVersion: infra.apiVersion,
            kind: machineTemplate.kind,
            name: machineTemplate.name,
            namespace: spec.namespace,
          },
          // k0smotron v2.3.0 prefers the contract reference; its webhook fills it from the
          // deprecated one only while empty and nobody owns it, so a template rotation would not
          // reach it (ADR-0013, seen live). Written by the app, both change together; v2.2.0
          // drops the unknown field with a warning.
          spec: {
            infrastructureRef: {
              apiGroup: machineTemplate.apiGroup,
              kind: machineTemplate.kind,
              name: machineTemplate.name,
            },
          },
        },
        k0sConfigSpec: compact({
          k0s: clusterConfig(spec, vip),
          args: [
            '--enable-worker',
            // Workloads, and so LoadBalancer Services, run on control plane nodes only in all-in-one.
            ...(spec.topology.mode === 'all-in-one'
              ? ['--no-taints']
              : [`--labels=${EXCLUDE_FROM_EXTERNAL_LB_LABEL}=`]),
            // ADR-0022: Konnectivity agents connect through the load balancer on 8132; where it
            // forwards only the API port (Google Cloud), the API server reaches the kubelets
            // directly instead. Further controllers join on 9443 via the first controller's
            // internal IP (k0smotron falls back to it when the endpoint does not answer).
            // Behind a virtual IP (kube-vip on Proxmox VE) all agents reach the one Konnectivity
            // server of the VIP holder; the other API servers have none, and aggregated APIs
            // such as metrics.k8s.io flap (measured: ~55 status writes per second).
            ...(infra.apiLoadBalancer?.apiPortOnly || infra.apiEndpointOnOneNode
              ? ['--disable-components=konnectivity-server']
              : []),
            ...cloudProviderArgs(spec, infra),
            KUBELET_ROOT_DIR,
          ],
          useSystemHostname: true,
          ...custom,
          // FP31-F-07: kube-vip with the controller's admin kubeconfig (localhost).
          ...(vip
            ? {
                files: [
                  ...(custom.files ?? []),
                  {
                    path: K0S_KUBE_VIP_PATH,
                    content: kubeVipDaemonSet(vip, K0S_ADMIN_KUBECONFIG),
                    permissions: '0644',
                  },
                ],
              }
            : {}),
        }),
      },
    };
  },

  workerBootstrapSpec({ spec, infra, pool }) {
    return compact({
      // FP7-F-08: workers follow the control plane only after it was upgraded.
      version: spec.kubernetes.workerVersion ?? spec.kubernetes.version,
      args: [
        ...cloudProviderArgs(spec, infra),
        KUBELET_ROOT_DIR,
        ...(pool.nodeLabels && Object.keys(pool.nodeLabels).length
          ? [`--labels=${sortedLabels(pool.nodeLabels)}`]
          : []),
      ],
      useSystemHostname: true,
      ...customizationFields(
        spec,
        infra,
        pool,
        spec.kubernetes.workerVersion ?? spec.kubernetes.version,
      ),
    });
  },
};
