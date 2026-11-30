import { describe, expect, it } from 'vitest';
import { renderManifests } from '../operator-manifests.js';
import { ClusterSpecSchema, type ClusterSpecInput } from './spec.js';
import { ADDON_PRESETS, VOLUME_TOPOLOGY_LABEL } from './addons.js';
import { kubeadmInstallScript } from './kubeadm.js';
import { transform, type TransformContext } from './transform.js';
import { wizardGaps } from './wizard-draft.js';

const ctx: TransformContext = { credential: { cloudName: 'infomaniak' } };

const openstack = (over: Partial<ClusterSpecInput> = {}): ClusterSpecInput => ({
  name: 'demo',
  namespace: 'team-a',
  labels: { env: 'test' },
  kubernetes: { version: 'v1.35.9+rke2r1' },
  topology: {
    mode: 'standard',
    controlPlane: { replicas: 3, machineSize: 'a2-ram4-disk0', rootVolumeSizeGB: 50 },
    workerPools: [
      { name: 'default', replicas: 2, machineSize: 'a4-ram8-disk50-perf1' },
      {
        name: 'gpu',
        replicas: 1,
        machineSize: 'a8-ram32-disk80-perf1',
        nodeLabels: { 'example.com/gpu': 'true' },
      },
    ],
  },
  infrastructure: {
    provider: 'openstack',
    credentialRef: 'infomaniak',
    image: '6f1b2a3c-0d4e-4f5a-8b6c-7d8e9fa0b1c2',
    externalNetwork: '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
    sshKeyName: 'my-keys',
  },
  ...over,
});

const aws = (over: Partial<ClusterSpecInput> = {}): ClusterSpecInput => ({
  name: 'demo-aws',
  kubernetes: { version: 'v1.35.9+rke2r1' },
  topology: {
    mode: 'standard',
    controlPlane: { replicas: 3, machineSize: 't3.large' },
    workerPools: [{ name: 'default', replicas: 2, machineSize: 't3.large' }],
  },
  infrastructure: {
    provider: 'aws',
    credentialRef: 'aws-dev',
    region: 'eu-central-1',
    image: 'ami-0e27250725fa51794',
    sshKeyName: 'ops',
  },
  ...over,
});

const allInOne = (base: ClusterSpecInput): ClusterSpecInput => ({
  ...base,
  name: `${base.name}-aio`,
  topology: {
    mode: 'all-in-one',
    controlPlane: { ...base.topology.controlPlane, replicas: 1 },
    workerPools: [],
  },
});

const render = (input: ClusterSpecInput) =>
  renderManifests(transform(ClusterSpecSchema.parse(input), ctx));

describe('transformation snapshots (FP5-F-01, NF-14)', () => {
  it('OpenStack standard (3 control plane + 2 pools) with CCM and CSI', () => {
    expect(render(openstack())).toMatchSnapshot();
  });
  it('OpenStack all-in-one', () => {
    expect(render(allInOne(openstack()))).toMatchSnapshot();
  });
  it('OpenStack without add-ons', () => {
    expect(
      render(openstack({ addons: { cloudControllerManager: false, csiDriver: false } })),
    ).toMatchSnapshot();
  });
  it('AWS standard with CCM and CSI', () => {
    expect(render(aws())).toMatchSnapshot();
  });
  it('AWS all-in-one', () => {
    expect(render(allInOne(aws()))).toMatchSnapshot();
  });
  it('AWS without add-ons', () => {
    expect(
      render(aws({ addons: { cloudControllerManager: false, csiDriver: false } })),
    ).toMatchSnapshot();
  });
  it('node customization and SSH keys (FP5-F-13)', () => {
    const spec = openstack({
      sshPublicKeys: ['ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExample admin@example'],
    });
    spec.topology.workerPools![0]!.customization = {
      files: [
        { path: '/etc/motd', content: 'managed by CAPI Navigator\n', permissions: '0644' },
        {
          path: '/etc/app/token',
          contentFromSecret: { name: 'app-token', key: 'token' },
          permissions: '0600',
        },
      ],
      preCommands: ['echo before'],
      postCommands: ['echo after'],
    };
    expect(render(spec)).toMatchSnapshot();
  });
});

describe('volumes across availability zones (ADR-0026)', () => {
  const clusterLabels = (input: ClusterSpecInput) =>
    transform(ClusterSpecSchema.parse(input), ctx).find((o) => o.kind === 'Cluster')!.metadata
      .labels!;
  const zoneFree = (base: ClusterSpecInput): ClusterSpecInput => ({
    ...base,
    infrastructure: {
      ...base.infrastructure,
      zoneBoundVolumes: false,
    } as ClusterSpecInput['infrastructure'],
  });

  it('labels the cluster for the Cinder CSI preset only when switched off', () => {
    expect(clusterLabels(openstack())[VOLUME_TOPOLOGY_LABEL]).toBeUndefined();
    expect(clusterLabels(zoneFree(openstack()))[VOLUME_TOPOLOGY_LABEL]).toBe('off');
    // Without the CSI driver there is nothing to switch.
    expect(
      clusterLabels({
        ...zoneFree(openstack()),
        addons: { cloudControllerManager: true, csiDriver: false },
      })[VOLUME_TOPOLOGY_LABEL],
    ).toBeUndefined();
  });

  it('the preset sets the CSI topology per cluster from the label', () => {
    const csi = ADDON_PRESETS.find((p) => p.id === 'openstack-csi')!;
    expect(csi.valuesTemplate).toContain(
      `topology: '{{ if eq (index .Cluster.metadata.labels "${VOLUME_TOPOLOGY_LABEL}") "off" }}false{{ else }}true{{ end }}'`,
    );
  });
});

describe('root disks (FP5-F-19)', () => {
  const templates = (input: ClusterSpecInput) =>
    renderManifests(
      transform(ClusterSpecSchema.parse(input), ctx).filter((o) =>
        o.kind.endsWith('MachineTemplate'),
      ),
    );

  it('OpenStack: Cinder root volume with type, also for flavors with local disk', () => {
    const spec = openstack();
    spec.topology.controlPlane.rootVolumeType = 'CEPH_1_perf1';
    spec.topology.workerPools![0]!.rootVolumeSizeGB = 120;
    spec.topology.workerPools![0]!.rootVolumeType = 'CEPH_1_perf1';
    expect(templates(spec)).toMatchSnapshot();
  });

  it('AWS: EBS root volume with size and type', () => {
    const spec = aws();
    spec.topology.controlPlane.rootVolumeSizeGB = 80;
    spec.topology.workerPools![0]!.rootVolumeSizeGB = 200;
    spec.topology.workerPools![0]!.rootVolumeType = 'gp2';
    expect(templates(spec)).toMatchSnapshot();
  });

  it('rejects a volume type without size on OpenStack and unknown EBS types', () => {
    const os = openstack();
    os.topology.workerPools![0]!.rootVolumeType = 'CEPH_1_perf1';
    expect(ClusterSpecSchema.safeParse(os).error?.issues[0]?.path.join('.')).toBe(
      'topology.workerPools.0.rootVolumeType',
    );
    const a = aws();
    a.topology.controlPlane.rootVolumeType = 'st1';
    expect(ClusterSpecSchema.safeParse(a).error?.issues[0]?.message).toMatch(/gp3, gp2/);
  });
});

describe('bastion host (FP5-F-20)', () => {
  const infraCluster = (input: ClusterSpecInput) =>
    renderManifests(
      transform(ClusterSpecSchema.parse(input), ctx).filter((o) =>
        /(OpenStack|AWS)Cluster$/.test(o.kind),
      ),
    );

  it('OpenStack: CAPO bastion with flavor, cluster image and key pair; disabled keeps the spec', () => {
    const on = openstack();
    (on.infrastructure as Record<string, unknown>).bastion = {
      enabled: true,
      machineSize: 'a1-ram2-disk20-perf1',
    };
    expect(infraCluster(on)).toMatchSnapshot();
    const off = openstack();
    (off.infrastructure as Record<string, unknown>).bastion = {
      enabled: false,
      machineSize: 'a1-ram2-disk20-perf1',
    };
    expect(infraCluster(off)).toMatch(/bastion:\n {4}enabled: false\n {4}spec:/);
  });

  it('AWS: CAPA bastion restricted to the allowed networks', () => {
    const on = aws();
    (on.infrastructure as Record<string, unknown>).bastion = {
      enabled: true,
      allowedCidrs: ['203.0.113.7/32'],
      machineSize: 't3.micro',
    };
    expect(infraCluster(on)).toMatchSnapshot();
  });

  it('validates key pair, flavor and networks per provider', () => {
    const msgs = (input: ClusterSpecInput) =>
      (ClusterSpecSchema.safeParse(input).error?.issues ?? []).map(
        (i) => `${i.path.join('.')}: ${i.message}`,
      );
    const os = openstack();
    delete (os.infrastructure as Record<string, unknown>).sshKeyName;
    (os.infrastructure as Record<string, unknown>).bastion = {
      enabled: true,
      allowedCidrs: ['203.0.113.7/32'],
    };
    expect(msgs(os)).toEqual([
      'infrastructure.sshKeyName: The bastion needs an SSH key pair of the cloud',
      'infrastructure.bastion.machineSize: Required for the bastion',
      'infrastructure.bastion.allowedCidrs: OpenStack (CAPO) cannot restrict SSH to the bastion; remove the networks',
    ]);
    const a = aws();
    (a.infrastructure as Record<string, unknown>).bastion = { enabled: true };
    expect(msgs(a)).toEqual([
      'infrastructure.bastion.allowedCidrs: Add at least one network allowed to connect via SSH',
    ]);
  });
});

describe('transformation rules', () => {
  it('is deterministic: same input, byte-identical YAML (hard rule 3)', () => {
    expect(render(openstack())).toBe(render(openstack()));
  });

  it('rotates only the templates of a changed group (hard rule 5)', () => {
    const names = (input: ClusterSpecInput) =>
      transform(ClusterSpecSchema.parse(input), ctx)
        .filter((o) => /Template$/.test(o.kind))
        .map((o) => o.metadata.name);
    const before = names(openstack());
    const changed = openstack();
    changed.topology.workerPools![0]!.machineSize = 'a8-ram16-disk50-perf1';
    const after = names(changed);
    const differ = after.filter((n) => !before.includes(n));
    expect(differ).toHaveLength(1);
    expect(differ[0]).toMatch(/^demo-default-[0-9a-f]{8}$/);
    // A replica change does not rotate anything.
    const scaled = openstack();
    scaled.topology.workerPools![0]!.replicas = 5;
    expect(names(scaled)).toEqual(before);
  });

  it('keeps generated names within 63 characters', () => {
    const long = openstack({ name: 'a'.repeat(40) });
    long.topology.workerPools![0]!.name = 'b'.repeat(12);
    for (const obj of transform(ClusterSpecSchema.parse(long), ctx)) {
      expect(obj.metadata.name.length).toBeLessThanOrEqual(63);
    }
  });

  it('labels every object and stores the spec on the Cluster (FP5-F-06, FP5-F-07)', () => {
    const objects = transform(ClusterSpecSchema.parse(openstack()), ctx);
    for (const o of objects)
      expect(o.metadata.labels?.['capi-navigator.io/managed-by']).toBe('capi-navigator');
    const cluster = objects.find((o) => o.kind === 'Cluster')!;
    const stored = JSON.parse(cluster.metadata.annotations!['capi-navigator.io/cluster-spec']!);
    expect(ClusterSpecSchema.parse(stored)).toEqual(ClusterSpecSchema.parse(openstack()));
  });

  it('never sets owner references or finalizers (POS-02)', () => {
    for (const o of transform(ClusterSpecSchema.parse(aws()), ctx)) {
      expect(o.metadata).not.toHaveProperty('ownerReferences');
      expect(o.metadata).not.toHaveProperty('finalizers');
    }
  });
});

describe('spec validation (acceptance FP-5)', () => {
  const issues = (input: ClusterSpecInput) => {
    const r = ClusterSpecSchema.safeParse(input);
    return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
  };

  it('accepts the fixtures', () => {
    expect(issues(openstack())).toEqual([]);
    expect(issues(aws())).toEqual([]);
    expect(issues(allInOne(aws()))).toEqual([]);
  });

  it('reports overlapping CIDRs before anything is created', () => {
    const r = issues(
      openstack({ kubernetes: { version: 'v1.35.9+rke2r1', podCidr: '10.6.0.0/16' } }),
    );
    expect(r.join('\n')).toMatch(/infrastructure.network.nodeCidr: Overlaps with the pod network/);
    expect(
      issues(
        openstack({ kubernetes: { version: 'v1.35.9+rke2r1', serviceCidr: '10.42.128.0/17' } }),
      ).join(),
    ).toMatch(/serviceCidr: Overlaps/);
  });

  it('enforces topology rules', () => {
    const noPools = openstack();
    noPools.topology.workerPools = [];
    expect(issues(noPools).join()).toMatch(/at least one worker pool/);
    // FP26-F-01: all-in-one with three nodes, but not without the API load balancer.
    const aio = allInOne(openstack());
    aio.topology.controlPlane.replicas = 3;
    expect(issues(aio)).toEqual([]);
    (aio.infrastructure as { apiServerLoadBalancer?: boolean }).apiServerLoadBalancer = false;
    expect(issues(aio).join()).toMatch(/load balancer/);
    const dup = openstack();
    dup.topology.workerPools![1]!.name = 'default';
    expect(issues(dup).join()).toMatch(/used twice/);
    const noLb = openstack();
    (noLb.infrastructure as { apiServerLoadBalancer?: boolean }).apiServerLoadBalancer = false;
    expect(issues(noLb).join()).toMatch(/load balancer/);
  });

  it('rejects invalid values', () => {
    expect(issues(openstack({ name: 'Demo_1' })).join()).toMatch(/name/);
    expect(issues(openstack({ kubernetes: { version: 'v1.35.9+k0s.0' } })).join()).toMatch(
      /RKE2 version/,
    );
    expect(issues(aws({ sshPublicKeys: ['not a key'] })).join()).toMatch(/OpenSSH/);
    expect(
      issues(
        openstack({ kubernetes: { version: 'v1.35.9+rke2r1', podCidr: '10.42.0.1/16' } }),
      ).join(),
    ).toMatch(/CIDR/);
  });
});

describe('AWS specifics', () => {
  it('sets an empty sshKeyName without key pair, since CAPA defaults it to "default"', () => {
    const spec = aws();
    delete (spec.infrastructure as { sshKeyName?: string }).sshKeyName;
    const objects = transform(ClusterSpecSchema.parse(spec), ctx);
    const cluster = objects.find((o) => o.kind === 'AWSCluster')!;
    expect((cluster.spec as { sshKeyName?: string }).sshKeyName).toBe('');
    for (const t of objects.filter((o) => o.kind === 'AWSMachineTemplate')) {
      expect(
        (t.spec as { template: { spec: { sshKeyName?: string } } }).template.spec.sshKeyName,
      ).toBe('');
    }
  });

  it('gzips the user data: EC2 allows 16 KB, a kubeadm control plane needs about 18 KB', () => {
    // CAPA v2.13.1 compresses only when uncompressedUserData is false, not when it is unset
    // (MachineScope.CompressUserData); without Secrets Manager (ADR-0003) the data goes to EC2.
    const objects = transform(
      ClusterSpecSchema.parse({ ...aws(), kubernetes: { flavor: 'kubeadm', version: 'v1.35.9' } }),
      ctx,
    );
    const templates = objects.filter((o) => o.kind === 'AWSMachineTemplate');
    expect(templates.length).toBeGreaterThan(1);
    for (const t of templates) {
      expect(
        (t.spec as { template: { spec: { uncompressedUserData?: boolean } } }).template.spec
          .uncompressedUserData,
      ).toBe(false);
    }
  });

  it('marks clusters with snapshot CRDs and controller for the CSI snapshot sidecar', () => {
    const label = (kubernetes: object, addons: object = {}) =>
      transform(ClusterSpecSchema.parse({ ...aws(), kubernetes, addons }), ctx).find(
        (o) => o.kind === 'Cluster',
      )!.metadata.labels?.['capi-navigator.io/volume-snapshots'];
    // RKE2 brings them; k0s and kubeadm only when the cluster's own tooling installs them.
    expect(label({ flavor: 'rke2', version: 'v1.35.9+rke2r1' })).toBe('true');
    expect(label({ flavor: 'k0s', version: 'v1.35.8+k0s.1' })).toBeUndefined();
    expect(label({ flavor: 'kubeadm', version: 'v1.35.9' })).toBeUndefined();
    expect(
      label(
        { flavor: 'k0s', version: 'v1.35.8+k0s.1' },
        { csiDriver: true, volumeSnapshots: true },
      ),
    ).toBe('true');
    // Without a CSI driver there is nothing to take snapshots.
    expect(label({ flavor: 'rke2', version: 'v1.35.9+rke2r1' }, { csiDriver: false })).toBe(
      undefined,
    );
  });

  it('allows all traffic between the nodes, as on OpenStack and Google Cloud (ADR-0042)', () => {
    for (const flavor of [
      { flavor: 'rke2', version: 'v1.35.9+rke2r1' },
      { flavor: 'k0s', version: 'v1.35.8+k0s.1' },
      { flavor: 'kubeadm', version: 'v1.35.9' },
    ] as const) {
      const objects = transform(ClusterSpecSchema.parse({ ...aws(), kubernetes: flavor }), ctx);
      const network = (
        objects.find((o) => o.kind === 'AWSCluster')!.spec as {
          network: { cni: { cniIngressRules: unknown[] } };
        }
      ).network;
      // CAPA uses CNI rules in the control plane and node groups, with both as source.
      expect(network.cni.cniIngressRules, flavor.flavor).toEqual([
        {
          description: 'All traffic between the nodes of the cluster',
          protocol: '-1',
          fromPort: -1,
          toPort: -1,
        },
      ]);
    }
  });

  it('never repeats a rule CAPA already creates in the node security group', () => {
    // CAPA v2.13.1 (securitygroups.go) gives the node group "Kubelet API" tcp/10250 from control
    // plane and nodes; CNI rules go into both groups, and AWS rejects a permission given twice.
    for (const flavor of [
      { flavor: 'rke2', version: 'v1.35.9+rke2r1' },
      { flavor: 'k0s', version: 'v1.35.8+k0s.1' },
      { flavor: 'kubeadm', version: 'v1.35.9' },
    ] as const) {
      const objects = transform(ClusterSpecSchema.parse({ ...aws(), kubernetes: flavor }), ctx);
      const network = (
        objects.find((o) => o.kind === 'AWSCluster')!.spec as {
          network: {
            cni: { cniIngressRules: { fromPort: number; protocol: string }[] };
            additionalControlPlaneIngressRules?: { fromPort: number; protocol: string }[];
          };
        }
      ).network;
      const kubelet = (r: { fromPort: number; protocol: string }) =>
        r.protocol === 'tcp' && r.fromPort === 10250;
      expect(network.cni.cniIngressRules.filter(kubelet), flavor.flavor).toEqual([]);
      if (flavor.flavor !== 'rke2') {
        // The control plane group has no such rule; the kubelet there stays reachable.
        expect(
          (network.additionalControlPlaneIngressRules ?? []).filter(kubelet),
          flavor.flavor,
        ).toHaveLength(1);
      }
    }
  });
});

describe('k0s flavor (FP-9)', () => {
  const k0s = (base: ClusterSpecInput): ClusterSpecInput => ({
    ...base,
    name: `${base.name}-k0s`,
    kubernetes: { flavor: 'k0s', version: 'v1.35.8+k0s.1' },
  });

  it('OpenStack standard with CCM and CSI (FP9-F-02, FP9-F-04)', () => {
    expect(render(k0s(openstack()))).toMatchSnapshot();
  });
  it('OpenStack all-in-one', () => {
    expect(render(allInOne(k0s(openstack())))).toMatchSnapshot();
  });
  it('references the control plane template in both forms, so rotations reach k0smotron v2.3.0 (ADR-0013)', () => {
    const objects = transform(ClusterSpecSchema.parse(k0s(openstack())), ctx);
    const kcp = objects.find((o) => o.kind === 'K0sControlPlane')!;
    const template = objects.find(
      (o) => o.kind === 'OpenStackMachineTemplate' && /-cp-/.test(o.metadata.name),
    )!;
    const mt = (
      kcp.spec as {
        machineTemplate: {
          infrastructureRef: { name: string };
          spec: { infrastructureRef: { apiGroup: string; kind: string; name: string } };
        };
      }
    ).machineTemplate;
    expect(mt.infrastructureRef.name).toBe(template.metadata.name);
    expect(mt.spec.infrastructureRef).toEqual({
      apiGroup: 'infrastructure.cluster.x-k8s.io',
      kind: 'OpenStackMachineTemplate',
      name: template.metadata.name,
    });
  });
  it('AWS standard', () => {
    expect(render(k0s(aws()))).toMatchSnapshot();
  });
  it('lets the nodes reach k0s ports behind the NLB through the NAT gateways (FP9-F-04, ADR-0012)', () => {
    // Seen live: the NLB is internet-facing, so nodes come from the NAT gateway addresses and
    // rules from security group roles never match; the Konnectivity agents stayed unready.
    const rulesOf = (spec: ClusterSpecInput) =>
      (
        transform(ClusterSpecSchema.parse(spec), ctx).find((o) => o.kind === 'AWSCluster')!
          .spec as {
          controlPlaneLoadBalancer: {
            ingressRules: { fromPort: number; natGatewaysIPsSource?: boolean }[];
          };
        }
      ).controlPlaneLoadBalancer.ingressRules;
    const natPorts = (spec: ClusterSpecInput) =>
      rulesOf(spec)
        .filter((r) => r.natGatewaysIPsSource)
        .map((r) => r.fromPort);
    expect(natPorts(k0s(aws()))).toEqual([8132, 9443]);
    // The API port is open to all; RKE2 reaches its supervisor port directly.
    expect(natPorts(aws())).toEqual([]);
  });

  it('lets the k0s ports behind the NLB through to the control plane nodes (FP9-F-04, ADR-0012)', () => {
    // Seen live: the NLB does not preserve client IPs and CAPA allows its security group on the
    // control plane only for 6443, so the 8132 and 9443 targets failed their health checks; a
    // replacement controller joined the first one directly on 9443 and timed out.
    const fromLb = (spec: ClusterSpecInput) =>
      (
        transform(ClusterSpecSchema.parse(spec), ctx).find((o) => o.kind === 'AWSCluster')!
          .spec as {
          network: {
            additionalControlPlaneIngressRules?: {
              fromPort: number;
              sourceSecurityGroupRoles?: string[];
            }[];
          };
        }
      ).network.additionalControlPlaneIngressRules
        ?.filter((r) => r.sourceSecurityGroupRoles?.join() === 'apiserver-lb,controlplane')
        .map((r) => r.fromPort) ?? [];
    expect(fromLb(k0s(aws()))).toEqual([8132, 9443]);
    expect(fromLb(aws())).toEqual([]);
  });

  it('node customization and SSH keys (FP9-F-03)', () => {
    const spec = k0s(
      openstack({ sshPublicKeys: ['ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExample admin@example'] }),
    );
    spec.topology.workerPools![0]!.customization = {
      files: [{ path: '/etc/motd', content: 'managed by CAPI Navigator\n', permissions: '0644' }],
      preCommands: ['echo before'],
      postCommands: ['echo after'],
    };
    const objects = transform(ClusterSpecSchema.parse(spec), ctx);
    expect(
      renderManifests(objects.filter((o) => o.kind === 'K0sWorkerConfigTemplate')),
    ).toMatchSnapshot();
  });
  it('gives files without a mode 0644, since k0smotron would write an empty one', () => {
    const spec = k0s(openstack());
    spec.topology.workerPools![0]!.customization = {
      files: [{ path: '/etc/motd', content: 'hello\n' }],
    };
    const template = transform(ClusterSpecSchema.parse(spec), ctx).find(
      (o) => o.kind === 'K0sWorkerConfigTemplate',
    )!;
    const files = (template.spec as { template: { spec: { files: object[] } } }).template.spec
      .files;
    expect(files).toEqual([{ path: '/etc/motd', content: 'hello\n', permissions: '0644' }]);
  });
  it('rotates templates on upgrade and keeps workers until the control plane is done', () => {
    const base = ClusterSpecSchema.parse(k0s(openstack()));
    const upgraded = ClusterSpecSchema.parse({
      ...k0s(openstack()),
      kubernetes: { flavor: 'k0s', version: 'v1.36.4+k0s.1', workerVersion: 'v1.35.8+k0s.1' },
    });
    const names = (s: typeof base) =>
      transform(s, ctx)
        .filter((o) => o.kind === 'K0sWorkerConfigTemplate')
        .map((o) => o.metadata.name);
    // Worker templates stay while workerVersion pins the old version (FP7-F-08).
    expect(names(upgraded)).toEqual(names(base));
    const cp = transform(upgraded, ctx).find((o) => o.kind === 'K0sControlPlane')!;
    expect((cp.spec as { version: string }).version).toBe('v1.36.4+k0s.1');
  });
  it('accepts only k0s versions for k0s', () => {
    const bad = ClusterSpecSchema.safeParse({
      ...k0s(openstack()),
      kubernetes: { flavor: 'k0s', version: 'v1.35.9+rke2r1' },
    });
    expect(bad.error?.issues[0]?.path.join('.')).toBe('kubernetes.version');
  });
});

describe('kubeadm flavor (FP-10)', () => {
  const kubeadm = (base: ClusterSpecInput): ClusterSpecInput => ({
    ...base,
    name: `${base.name}-kubeadm`,
    kubernetes: { flavor: 'kubeadm', version: 'v1.35.9' },
  });

  it('OpenStack standard with CNI, CCM and CSI (FP10-F-01, FP10-F-04, FP10-F-06)', () => {
    expect(render(kubeadm(openstack()))).toMatchSnapshot();
  });
  it('OpenStack all-in-one: no control plane taint', () => {
    const objects = transform(ClusterSpecSchema.parse(allInOne(kubeadm(openstack()))), ctx);
    const kcp = objects.find((o) => o.kind === 'KubeadmControlPlane')!;
    const reg = (
      kcp.spec as {
        kubeadmConfigSpec: { initConfiguration: { nodeRegistration: { taints?: unknown[] } } };
      }
    ).kubeadmConfigSpec.initConfiguration.nodeRegistration;
    expect(reg.taints).toEqual([]);
    expect(render(allInOne(kubeadm(openstack())))).toMatchSnapshot();
  });
  it('AWS standard', () => {
    expect(render(kubeadm(aws()))).toMatchSnapshot();
  });
  it('install script with mirrors (FP10-F-02, FP10-F-09)', () => {
    const spec = ClusterSpecSchema.parse({
      ...kubeadm(openstack()),
      kubernetes: {
        flavor: 'kubeadm',
        version: 'v1.34.12',
        packageRepository: 'https://mirror.example/k8s/',
        binaryDownloads: 'https://mirror.example/github',
      },
    });
    const script = kubeadmInstallScript(spec, spec.kubernetes.version);
    expect(script).toContain('PKGS="https://mirror.example/k8s/core:/stable:/v1.34"');
    expect(script).toContain('DOWNLOADS="https://mirror.example/github"');
    expect(script).toContain('K8S_VERSION="1.34.12"');
    expect(script).toMatchSnapshot();
  });
  it('node customization runs after the install script (FP10-F-05)', () => {
    const spec = kubeadm(openstack());
    spec.topology.workerPools![0]!.customization = {
      files: [{ path: '/etc/motd', content: 'managed\n', permissions: '0644' }],
      preCommands: ['echo before'],
      postCommands: ['echo after'],
    };
    const t = transform(ClusterSpecSchema.parse(spec), ctx).find(
      (o) => o.kind === 'KubeadmConfigTemplate' && o.metadata.name.includes('-default-'),
    )!;
    const s = (t.spec as { template: { spec: Record<string, string[]> } }).template.spec;
    expect(s.preKubeadmCommands).toEqual([
      // ADR-0032: a failed installation ends the bootstrap, kubeadm join never runs.
      '/usr/local/bin/capi-navigator-install-kubernetes.sh || exit 1',
      'echo before',
    ]);
    expect(s.postKubeadmCommands).toEqual(['echo after']);
  });
  it('labels the cluster for the Calico preset unless the CNI is switched off', () => {
    const labels = (input: ClusterSpecInput) =>
      transform(ClusterSpecSchema.parse(input), ctx).find((o) => o.kind === 'Cluster')!.metadata
        .labels!;
    expect(labels(kubeadm(openstack()))['capi-navigator.io/cni']).toBe('calico');
    expect(
      labels({ ...kubeadm(openstack()), addons: { cni: 'none' } })['capi-navigator.io/cni'],
    ).toBeUndefined();
    // RKE2 brings its own CNI.
    expect(labels(openstack())['capi-navigator.io/cni']).toBeUndefined();
  });
  it('rotates worker templates on upgrade (FP10-F-07)', () => {
    const names = (version: string) =>
      transform(
        ClusterSpecSchema.parse({
          ...kubeadm(openstack()),
          kubernetes: { flavor: 'kubeadm', version },
        }),
        ctx,
      )
        .filter((o) => o.kind === 'KubeadmConfigTemplate')
        .map((o) => o.metadata.name);
    expect(names('v1.36.5')).not.toEqual(names('v1.35.9'));
  });
});

describe('kubeadm install script runs in bash (FP10-F-02)', () => {
  it('is valid bash and picks the package version without breaking the pipe', async () => {
    const { execFileSync } = await import('node:child_process');
    const spec = ClusterSpecSchema.parse({
      ...openstack(),
      kubernetes: { flavor: 'kubeadm', version: 'v1.35.9' },
    });
    const script = kubeadmInstallScript(spec, 'v1.35.9');
    execFileSync('bash', ['-n'], { input: script });
    // The version lookup under pipefail with a long package list (an early awk exit broke the
    // pipe and ended the script silently, seen live on Infomaniak).
    const program = /awk -v v="\$\{K8S_VERSION\}-" '([^']+)'/.exec(script)![1]!;
    const list =
      'for i in $(seq 1 5000); do echo "   kubeadm | 1.35.8-1.1 | x"; done; echo "   kubeadm | 1.35.9-1.1 | x"; for i in $(seq 1 5000); do echo "   kubeadm | 1.35.7-1.1 | x"; done';
    const out = execFileSync('bash', [
      '-c',
      `set -euo pipefail; pkg=$( { ${list}; } | awk -v v="1.35.9-" '${program}'); echo "$pkg"`,
    ]).toString();
    expect(out.trim()).toBe('1.35.9-1.1');
  });

  // ADR-0032: Cluster API images bring kubeadm, kubelet, containerd and the node preparation.
  const runWithStubs = async (kubeadmVersion: string) => {
    const { execFileSync } = await import('node:child_process');
    const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const bin = mkdtempSync(join(tmpdir(), 'kubeadm-stubs-'));
    const stub = (name: string, body: string) =>
      writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
    stub('kubeadm', `[ "$1 $2 $3" = "version -o short" ] && echo ${kubeadmVersion}`);
    for (const forbidden of ['modprobe', 'sysctl', 'swapoff', 'curl', 'apt-get', 'dnf', 'tar'])
      stub(forbidden, `echo "UNEXPECTED ${forbidden}" >&2; exit 99`);
    const spec = ClusterSpecSchema.parse({
      ...openstack(),
      kubernetes: { flavor: 'kubeadm', version: 'v1.35.9' },
    });
    try {
      return execFileSync('bash', ['-c', kubeadmInstallScript(spec, 'v1.35.9')], {
        env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
        stdio: ['ignore', 'pipe', 'pipe'],
      }).toString();
    } finally {
      rmSync(bin, { recursive: true, force: true });
    }
  };
  it('installs nothing on a Cluster API image of the selected version (ADR-0032)', async () => {
    expect(await runWithStubs('v1.35.9')).toContain(
      'kubeadm v1.35.9 is preinstalled (Cluster API image), nothing to install',
    );
  });
  it('on an image of another version changes only the Kubernetes packages (ADR-0032)', async () => {
    // The script does not stop early: it goes on to prepare and install (which fails here without
    // root and with the stubs); containerd stays untouched, as the guard below shows.
    await expect(runWithStubs('v1.34.12')).rejects.toThrow();
    const script = kubeadmInstallScript(
      ClusterSpecSchema.parse({
        ...openstack(),
        kubernetes: { flavor: 'kubeadm', version: 'v1.35.9' },
      }),
      'v1.35.9',
    );
    expect(script).toContain('--allow-change-held-packages');
    expect(script).toMatch(/if \[ "\$PREINSTALLED" = false \]; then\n# containerd and runc/);
    // Whatever happened, the node runs kubeadm of exactly the selected version or stops.
    expect(script).toMatch(/kubeadm version -o short.*!= "v\$\{K8S_VERSION\}"/);
  });
});

describe('the wizard edits the snapshot specs without loss (FP40-F-03)', () => {
  const flavor = (base: ClusterSpecInput, kubernetes: ClusterSpecInput['kubernetes']) => ({
    ...base,
    kubernetes,
  });
  const k0s = (base: ClusterSpecInput) => flavor(base, { flavor: 'k0s', version: 'v1.35.8+k0s.1' });
  const kubeadm = (base: ClusterSpecInput) =>
    flavor(base, { flavor: 'kubeadm', version: 'v1.35.9' });
  const customized = (base: ClusterSpecInput): ClusterSpecInput => {
    const spec = structuredClone({
      ...base,
      sshPublicKeys: ['ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExample admin@example'],
    });
    spec.topology.workerPools![0]!.customization = {
      files: [
        { path: '/etc/motd', content: 'managed by CAPI Navigator\n', permissions: '0644' },
        {
          path: '/etc/app/token',
          contentFromSecret: { name: 'app-token', key: 'token' },
          permissions: '0600',
        },
      ],
      preCommands: ['echo before'],
      postCommands: ['echo after'],
    };
    return spec;
  };
  const rootDisks = (base: ClusterSpecInput, type: string): ClusterSpecInput => {
    const spec = structuredClone(base);
    spec.topology.controlPlane.rootVolumeSizeGB = 80;
    spec.topology.workerPools![0]!.rootVolumeSizeGB = 120;
    spec.topology.workerPools![0]!.rootVolumeType = type;
    return spec;
  };
  const bastion = (base: ClusterSpecInput, value: Record<string, unknown>): ClusterSpecInput => ({
    ...base,
    infrastructure: {
      ...base.infrastructure,
      bastion: value,
    } as ClusterSpecInput['infrastructure'],
  });
  const noAddons = { addons: { cloudControllerManager: false, csiDriver: false } };
  const specs: Record<string, ClusterSpecInput> = {
    'OpenStack standard': openstack(),
    'OpenStack all-in-one': allInOne(openstack()),
    'OpenStack without add-ons': openstack(noAddons),
    'AWS standard': aws(),
    'AWS all-in-one': allInOne(aws()),
    'AWS without add-ons': aws(noAddons),
    'node customization and SSH keys': customized(openstack()),
    'OpenStack root disks': rootDisks(openstack(), 'CEPH_1_perf1'),
    'AWS root disks': rootDisks(aws(), 'gp2'),
    'OpenStack bastion': bastion(openstack(), {
      enabled: true,
      machineSize: 'a1-ram2-disk20-perf1',
    }),
    'AWS bastion': bastion(aws(), {
      enabled: true,
      allowedCidrs: ['203.0.113.7/32'],
      machineSize: 't3.micro',
    }),
    'k0s OpenStack standard': k0s(openstack()),
    'k0s OpenStack all-in-one': allInOne(k0s(openstack())),
    'k0s AWS standard': k0s(aws()),
    'k0s customization': customized(k0s(openstack())),
    'kubeadm OpenStack standard': kubeadm(openstack()),
    'kubeadm OpenStack all-in-one': allInOne(kubeadm(openstack())),
    'kubeadm AWS standard': kubeadm(aws()),
    'kubeadm with mirrors': flavor(openstack(), {
      flavor: 'kubeadm',
      version: 'v1.34.12',
      packageRepository: 'https://mirror.example/k8s/',
      binaryDownloads: 'https://mirror.example/github',
    }),
  };
  it.each(Object.entries(specs))('%s', (_, spec) => {
    expect(wizardGaps(spec)).toEqual([]);
  });
});
