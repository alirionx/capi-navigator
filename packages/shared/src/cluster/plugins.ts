import type { LookupKind, ProxmoxMachineSize } from '../credentials.js';
import type { ManifestObject } from '../operator-manifests.js';
import type { AirGapArtifact } from './air-gap.js';
import type { InfraForm } from './infra-form.js';
import type { ClusterSpec, Infrastructure, MachineGroup } from './spec.js';

/**
 * Keeps nodes out of the backends of LoadBalancer Services; kubeadm sets it on control plane nodes
 * by default and the CCMs honor it. CAPO opens NodePorts only for workers (FP5-F-10, FP9-F-04).
 */
export const EXCLUDE_FROM_EXTERNAL_LB_LABEL =
  'node.kubernetes.io/exclude-from-external-load-balancers';

/** Resolved, non-secret facts the transformation needs besides the spec. */
export interface TransformContext {
  credential: {
    /** OpenStack: entry of the clouds.yaml (identityRef.cloudName). */
    cloudName?: string;
    /** The credential's Secret, for providers that reference it directly (CAPG credentialsRef). */
    secret?: { name: string; namespace: string };
    /** Machine sizes kept with the credential, for providers without flavors (FP31-F-04). */
    machineSizes?: ProxmoxMachineSize[];
  };
}

/**
 * Network needs of a Kubernetes distribution (ADR-0012). Infrastructure plugins turn them into
 * load balancer listeners and security group rules, so a new distribution needs no change in
 * the infrastructure plugins.
 */
export interface FlavorNetwork {
  /** Ports the control plane accepts from all nodes, besides the Kubernetes API (6443). */
  controlPlanePorts: {
    port: number;
    description: string;
    /** Reached through the API load balancer (listener on the load balancer). */
    viaLoadBalancer: boolean;
  }[];
  /** Traffic between all nodes, e.g. of the CNI; for providers without in-cluster allow-all. */
  nodeTraffic: {
    /** IP protocol: tcp, udp or a protocol number like "4" (IP-in-IP). */
    protocol: 'tcp' | 'udp' | '4';
    fromPort: number;
    toPort: number;
    description: string;
  }[];
}

export interface ObjectRef {
  apiGroup: string;
  kind: string;
  name: string;
}

/**
 * Infrastructure part of a provider plugin (section 5, `InfraProviderPlugin`): everything that
 * is specific to the cloud. Pure functions; the generic transformation only uses this interface.
 */
export interface InfraTransformPlugin<T extends Infrastructure = Infrastructure> {
  provider: T['provider'];
  infraClusterKind: string;
  machineTemplateKind: string;
  apiVersion: string;
  /** The provider's forms in wizard, details and day 2 (FP25-F-05). */
  form: InfraForm;
  /** OpenStackCluster / AWSCluster. */
  infraCluster(
    spec: ClusterSpec,
    infra: T,
    ctx: TransformContext,
    labels: Record<string, string>,
    network: FlavorNetwork,
  ): ManifestObject;
  /** `spec.template.spec` of the machine template of one group. */
  machineTemplateSpec(
    spec: ClusterSpec,
    infra: T,
    group: MachineGroup,
    role: 'control-plane' | 'worker',
    ctx?: TransformContext,
  ): Record<string, unknown>;
  /**
   * Virtual IP of the API server when the infrastructure has no load balancer (FP31-F-07): the
   * distribution runs kube-vip on its control plane nodes to hold it.
   */
  apiVip?(infra: T): string;
  /**
   * Address clashes with the other infrastructure clusters of the management cluster (blockers),
   * for providers where the user hands out addresses (FP31-F-08).
   */
  addressConflicts?(spec: ClusterSpec, infra: T, others: Record<string, unknown>[]): string[];
  /** Overlaps that only some clouds refuse (warnings for new clusters, FP5-F-21). */
  addressWarnings?(spec: ClusterSpec, infra: T, others: Record<string, unknown>[]): string[];
  /**
   * FP34-F-14, FP34-F-15: providers where every cluster may need addresses or a network of its
   * own. A blueprint of them carries a pool, and each cluster created from it gets a free part.
   */
  addressPool?: {
    /** What the pool holds: addresses (Proxmox VE) or node networks (OpenStack). */
    kind: 'addresses' | 'networks';
    /** Every blueprint needs a pool (Proxmox VE), or the pool is optional (OpenStack). */
    required: boolean;
    /** Blueprints of hosted control planes may use the pool. */
    hosted: boolean;
    /** Selection list of the credential whose values count as used, e.g. a project's subnets. */
    lookup?: LookupKind;
    /** Pool suggested for a new blueprint, if the provider recommends one. */
    suggest?(infra: T): string[];
    /** Hint when the pool is used up (409). */
    exhaustedHint: string;
    /** Pool entries the provider cannot use, checked when the blueprint is saved. */
    issues(spec: ClusterSpec, infra: T, pool: string[]): string[];
    /** Addresses or networks the other infrastructure clusters of the management cluster use. */
    used(others: Record<string, unknown>[]): string[];
    /** The infrastructure with addresses from the pool, or why the pool does not suffice. */
    assign(spec: ClusterSpec, infra: T, pool: string[], used: string[]): T | string;
    /**
     * FP40-F-10: the infrastructure of a changed cluster with as many further addresses from the
     * pool as its nodes now need, its own addresses kept; unchanged if it has enough. Unset when
     * the pool's part does not depend on the size (a node network).
     */
    grow?(spec: ClusterSpec, infra: T, pool: string[], used: string[]): T | string;
  };
  /** Likely mistakes that do not block, shown in the preview, e.g. public DNS when air-gapped. */
  warnings?(spec: ClusterSpec, infra: T): string[];
  /** Problems the spec alone cannot show, e.g. a size the credential does not know (blockers). */
  validate?(spec: ClusterSpec, infra: T, ctx: TransformContext): string[];
  /** Failure domain for worker MachineDeployments, if any. */
  failureDomain?(infra: T): string | undefined;
  /**
   * Node identity from cloud-init instance data (ADR-0004): providerID and node name as
   * Jinja templates rendered on the node.
   */
  nodeIdentity(infra: T): { providerId: string; nodeName: string };
  /** Commands every node runs first, before the distribution is installed (as root). */
  nodePreparation?: string[];
  /**
   * Further preparation that needs the internet, e.g. installing a package; left out for
   * air-gapped clusters, whose images must already contain it (FP29-F-15).
   */
  onlineNodePreparation?: string[];
  /**
   * Shell command printing the node's IPv4 address, for infrastructures whose CCM takes the node
   * address from the kubelet (`--node-ip`) instead of instance metadata (FP31-F-11). Kubelets
   * with an external cloud provider report none of their own (k0s from Kubernetes 1.36, FP-31
   * live test); distributions that do not set `--node-ip` themselves pass it on.
   */
  nodeAddressCommand?(infra: T): string;
  /**
   * Limits of the API load balancer the distributions adapt to (ADR-0022). Unset: it forwards
   * the ports a distribution asks for (`FlavorNetwork`) and checks the API server by TCP.
   */
  apiLoadBalancer?: {
    /** Port the load balancer listens on (Cluster.spec.clusterNetwork.apiServerPort). */
    port: number;
    /** Only the API port is forwarded; other control plane ports are not reachable through it. */
    apiPortOnly: boolean;
    /** Health check by HTTPS /readyz without credentials: the API server must allow anonymous. */
    anonymousHealthCheck: boolean;
  };
  /**
   * ADR-0022 (update 2026-11-29): the API endpoint is a virtual IP that one control plane node
   * holds at a time (kube-vip ARP), not a load balancer. Every connection to the endpoint, on any
   * port, reaches that one node, so distributions must not rely on it to spread connections over
   * the control plane nodes (k0s Konnectivity agents).
   */
  apiEndpointOnOneNode?: boolean;
  /**
   * Node addresses the cluster may use, if the infrastructure assigns them from a fixed list
   * (Proxmox VE). A rollout creates the new machine before it removes the old one and needs a
   * free address; the change preview warns when there is none.
   */
  nodeAddressCount?(infra: T): number;
  /**
   * FP-24, ADR-0034: the infrastructure can run workers of hosted control planes. `infraCluster`
   * then leaves out the API load balancer and waits for the endpoint k0smotron writes; `endpoint`
   * gives k0smotron a fixed address where the host's load balancer cannot announce one by itself
   * (kube-vip on Proxmox VE). Unset: no hosted control planes (Google Cloud).
   */
  hosted?: {
    endpoint?(infra: T): { externalAddress: string; serviceAnnotations: Record<string, string> };
    /** i18n key of a notice the wizard shows for hosted control planes on this infrastructure. */
    wizardNotice?: string;
  };
  /** Plurals for reading and watching the provider's objects (FP-6). */
  resources: {
    infraClusterPlural: string;
    machineKind: string;
    machinePlural: string;
    machineTemplatePlural: string;
  };
  /** Size, image and root disk of a running machine from its infra machine spec (FP6-F-02). */
  machineDetails(infraMachineSpec: Record<string, unknown>): MachineDetails;
  /** Bastion address and state from the infra cluster status (FP5-F-20). */
  bastionStatus(infraClusterStatus: Record<string, unknown>): {
    publicIP?: string;
    privateIP?: string;
    state?: string;
  };
  /** Facts for the infrastructure card of the detail view (region, network, …), from the spec. */
  infraFacts(infra: T): { label: string; value: string }[];
  /** Labels on the Cluster that select the CCM/CSI presets (FP5-F-09, FP5-F-17). */
  addonLabels(spec: ClusterSpec): Record<string, string>;
  /** Extra objects, e.g. the ClusterResourceSet that delivers the OpenStack cloud config. */
  extraObjects(spec: ClusterSpec, infra: T, labels: Record<string, string>): ManifestObject[];
}

/** What the cluster detail view shows per machine (FP6-F-02). */
export interface MachineDetails {
  size?: string;
  image?: string;
  rootVolumeGB?: number;
  rootVolumeType?: string;
}

/** Kubernetes distribution (section 5, `BootstrapFlavorPlugin`): RKE2 in FP-5, k0s in FP-9. */
export interface BootstrapFlavorPlugin {
  flavor: ClusterSpec['kubernetes']['flavor'];
  /** Ports and node traffic the distribution needs (ADR-0012). */
  network: FlavorNetwork;
  /** CNI of the distribution's clusters; managed namespaces need Calico (FP36-F-03a). */
  cni: 'calico' | 'other';
  /** The distribution ships no CNI; a CNI preset is rolled out unless switched off (FP10-F-04). */
  needsCni?: boolean;
  /**
   * The distribution brings the CSI snapshot CRDs and the snapshot controller (RKE2), so CSI drivers
   * can take volume snapshots, e.g. for Velero. Otherwise a cluster may switch it on when its own
   * tooling installs them (`addons.volumeSnapshots`).
   */
  volumeSnapshots?: boolean;
  /**
   * Installs Kubernetes from packages and release binaries at first boot; mirrors apply (FP10-F-09).
   * The wizard explains the trade-offs (FP10-F-08).
   */
  installsPackages?: boolean;
  /**
   * Installation without internet from the internal registry (FP-29 part B). `artifact`: the
   * binaries of a version, pinned in the spec (RKE2, k0s); without it the image brings them (a
   * Cluster API image for kubeadm, ADR-0032). Unset: the distribution cannot run air-gapped.
   */
  airGap?: { artifact?(version: string): AirGapArtifact };
  /** Display name and the fields node customization maps to, for help texts (POS-04). */
  displayName: string;
  customizationFields: { preCommands: string; postCommands: string };
  /**
   * Version for Machine/MachineDeployment as the kubelet reports it; CAPI compares both exactly
   * for the UpToDate condition. Defaults to the distribution version.
   */
  machineVersion?(version: string): string;
  /**
   * How the control plane takes changes (ADR-0013). `replacementBlocked`: changes that replace
   * control plane machines are refused with this reason, unless the installed provider
   * `replacementFixedIn.provider` (catalog ID) is at least `replacementFixedIn.version`.
   */
  controlPlaneUpdates?: {
    /** Shown in the preview when the control plane shrinks (FP26-F-03). */
    scaleDownWarning?: string;
    replacementBlocked?: string;
    replacementFixedIn?: { provider: string; version: string };
  };
  controlPlaneRef(spec: ClusterSpec): ObjectRef;
  /**
   * FP-24, ADR-0034: hosted control planes, as pods in a host cluster (`topology.mode` "hosted").
   * Unset: the distribution has none.
   */
  hosted?: {
    controlPlaneResource: { group: string; version: string; kind: string; plural: string };
    controlPlane(args: {
      spec: ClusterSpec;
      infra: InfraTransformPlugin;
      labels: Record<string, string>;
    }): ManifestObject;
  };
  controlPlane(args: {
    spec: ClusterSpec;
    infra: InfraTransformPlugin;
    machineTemplate: ObjectRef;
    labels: Record<string, string>;
  }): ManifestObject;
  /** Worker bootstrap template `spec.template.spec`; the generic part names it by content hash. */
  workerBootstrapSpec(args: {
    spec: ClusterSpec;
    infra: InfraTransformPlugin;
    pool: ClusterSpec['topology']['workerPools'][number];
  }): Record<string, unknown>;
  bootstrapTemplate: { apiVersion: string; apiGroup: string; kind: string };
  /**
   * Further management cluster objects of the cluster, e.g. drain rules for components the
   * distribution ships (removed with the cluster by label).
   */
  extraObjects?(spec: ClusterSpec, labels: Record<string, string>): ManifestObject[];
  /** Control plane resource for reading and watching (FP-6). */
  controlPlaneResource: { group: string; version: string; kind: string; plural: string };
  /**
   * FP39-F-03, ADR-0047: bootstrap config kinds whose data Secrets the management cluster backup
   * leaves out, because their provider writes them again after a restore and would conflict with
   * the copy clusterctl restored.
   */
  regeneratedBootstrapData?: string[];
  /** Bootstrap templates and per-machine configs, for the resources tab (FP7-F-01). */
  bootstrapResources: {
    group: string;
    version: string;
    templateKind: string;
    templatePlural: string;
    configKind: string;
    configPlural: string;
  };
}
