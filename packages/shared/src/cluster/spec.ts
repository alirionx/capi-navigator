import { z } from 'zod';
import { InternalRegistrySchema } from '../connections.js';
import { AwsRegionSchema, CredentialNameSchema, GcpRegionSchema } from '../credentials.js';
import {
  cidrsOverlap,
  ipv4RangeInCidr,
  ipv4RangesOverlap,
  parseIpv4Cidr,
  parseIpv4Range,
} from './cidr.js';

/**
 * The cluster spec (section 5 of the requirements): the simplified, typed input model that pure
 * transformations translate into CAPI manifests. It is stored as annotation on the Cluster
 * (FP5-F-07) and stays the source of truth (hard rule 4).
 */

const dnsLabel = (max: number, what: string) =>
  z
    .string()
    .min(1, 'Required')
    .max(max, `At most ${max} characters`)
    .regex(
      /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/,
      `${what}: lowercase letters, digits and "-"; must start and end with a letter or digit`,
    );

const CidrSchema = z
  .string()
  .trim()
  .refine((v) => !!parseIpv4Cidr(v), 'An IPv4 network in CIDR notation, e.g. 10.42.0.0/16');

/** Label prefixes the app or CAPI set themselves; users cannot set or remove them (FP6-F-07). */
export const RESERVED_LABEL_PREFIXES = ['capi-navigator.io/', 'cluster.x-k8s.io/'] as const;
export const isReservedLabel = (key: string) =>
  RESERVED_LABEL_PREFIXES.some((p) => key.startsWith(p));

export const LabelsSchema = z.record(
  z
    .string()
    .regex(/^([a-z0-9.-]+\/)?[A-Za-z0-9]([-A-Za-z0-9_.]*[A-Za-z0-9])?$/, 'Invalid label key'),
  z
    .string()
    .regex(/^(([A-Za-z0-9][-A-Za-z0-9_.]*)?[A-Za-z0-9])?$/, 'Invalid label value')
    .max(63),
);

/** Cluster labels chosen by users: no reserved prefixes (FP6-F-07). */
export const UserLabelsSchema = LabelsSchema.refine(
  (labels) => !Object.keys(labels).some(isReservedLabel),
  `Labels under ${RESERVED_LABEL_PREFIXES.join(' or ')} are reserved`,
);

/** Extra cloud-init configuration per group (FP5-F-13, US-16). Runs as root on the nodes. */
export const NodeCustomizationSchema = z.object({
  files: z
    .array(
      z
        .object({
          path: z.string().regex(/^\/[^\0]*$/, 'An absolute path'),
          /** Inline content; do not put secrets here (FP5-F-14). */
          content: z
            .string()
            .max(64 * 1024)
            .optional(),
          /** Content from a Secret in the cluster's namespace (FP5-F-14 SHOULD). */
          contentFromSecret: z
            .object({ name: z.string().min(1), key: z.string().min(1) })
            .optional(),
          permissions: z
            .string()
            .regex(/^0[0-7]{3}$/, 'Octal like 0644')
            .optional(),
          owner: z.string().max(64).optional(),
        })
        .refine((f) => (f.content !== undefined) !== (f.contentFromSecret !== undefined), {
          message: 'Either inline content or a Secret reference',
        }),
    )
    .max(50)
    .default([]),
  /** Before the Kubernetes installation (RKE2: preRKE2Commands). */
  preCommands: z.array(z.string().min(1).max(4096)).max(50).default([]),
  /** After the Kubernetes installation (RKE2: postRKE2Commands). */
  postCommands: z.array(z.string().min(1).max(4096)).max(50).default([]),
});
export type NodeCustomization = z.infer<typeof NodeCustomizationSchema>;

const MachineGroupFields = {
  /** Flavor (OpenStack) or instance type (AWS). */
  machineSize: z.string().trim().min(1, 'Required').max(255),
  /** Overrides infrastructure.image for this group. */
  image: z.string().trim().max(255).optional(),
  /**
   * Root disk in GB (FP5-F-19). OpenStack: boot from a Cinder volume of this size instead of the
   * flavor's local disk; required for flavors without local disk. AWS: EBS root volume, default 50.
   */
  rootVolumeSizeGB: z.int().min(10).max(4000).optional(),
  /** Cinder volume type (OpenStack) or EBS volume type (AWS, default gp3) of the root disk. */
  rootVolumeType: z.string().trim().min(1).max(255).optional(),
  /** ISO timestamp of the last "Rebuild nodes" of this group (FP7-F-11). */
  rebuildRequestedAt: z.string().optional(),
  customization: NodeCustomizationSchema.optional(),
};

export const ControlPlaneSchema = z.object({
  ...MachineGroupFields,
  replicas: z.union([z.literal(1), z.literal(3), z.literal(5)]).default(1),
});

/** Pool names are short so that template names stay within 63 characters (hard rule 5). */
export const WorkerPoolSchema = z.object({
  ...MachineGroupFields,
  name: dnsLabel(12, 'Pool name'),
  replicas: z.int().min(0).max(100).default(2),
  nodeLabels: LabelsSchema.optional(),
  /** Overrides the cluster-wide rollout settings for this pool (FP7-F-18). */
  rollout: z
    .object({ maxSurge: z.int().min(0).max(10), maxUnavailable: z.int().min(0).max(10) })
    .optional(),
});
export type WorkerPool = z.infer<typeof WorkerPoolSchema>;
export type ControlPlane = z.infer<typeof ControlPlaneSchema>;
export type MachineGroup = Pick<
  WorkerPool,
  | 'machineSize'
  | 'image'
  | 'rootVolumeSizeGB'
  | 'rootVolumeType'
  | 'customization'
  | 'rebuildRequestedAt'
>;

/**
 * EBS volume types that can boot an instance without extra settings. st1/sc1 cannot be root
 * volumes; io1/io2 need provisioned IOPS (not offered yet).
 */
export const AWS_ROOT_VOLUME_TYPES = ['gp3', 'gp2'] as const;

/**
 * Bastion host for SSH access to the nodes (FP5-F-20). Both providers attach a cloud key pair
 * (`sshKeyName`); CAPA restricts SSH to `allowedCidrs`, CAPO v0.15 opens SSH to the bastion to
 * everyone (not configurable), so OpenStack takes no CIDRs.
 */
export const BastionSchema = z.object({
  enabled: z.boolean().default(false),
  /** Flavor (OpenStack, required) or instance type (AWS, default by CAPA). */
  machineSize: z.string().trim().min(1).max(255).optional(),
  /** Image ID / AMI; default: the cluster image (OpenStack) or CAPA's bastion AMI (AWS). */
  image: z.string().trim().min(1).max(255).optional(),
  /** Source networks allowed to SSH to the bastion (AWS only). */
  allowedCidrs: z.array(CidrSchema).max(20).optional(),
});
export type Bastion = z.infer<typeof BastionSchema>;

export const OpenStackInfraSchema = z.object({
  provider: z.literal('openstack'),
  /** Stored credentials = OpenStackClusterIdentity (FP-4, ADR-0002). */
  credentialRef: CredentialNameSchema,
  /** Image ID (FP4-F-05 list); CAPO requires a UUID. */
  image: z.uuid('An image ID (UUID) from the image list'),
  /** External network ID for router and floating IPs; CAPO requires a UUID. */
  externalNetwork: z.uuid('A network ID (UUID) from the external network list'),
  network: z
    .object({
      nodeCidr: CidrSchema.default('10.6.0.0/24'),
      dnsNameservers: z.array(z.ipv4()).min(1).max(5).default(['1.1.1.1', '8.8.8.8']),
    })
    .default({ nodeCidr: '10.6.0.0/24', dnsNameservers: ['1.1.1.1', '8.8.8.8'] }),
  /** Octavia load balancer for the API server. */
  apiServerLoadBalancer: z.boolean().default(true),
  failureDomain: z.string().trim().max(255).optional(),
  sshKeyName: z.string().trim().max(255).optional(),
  bastion: BastionSchema.optional(),
  /**
   * Cinder volumes bound to their availability zone (CSI topology, the default). Off for clouds
   * that attach volumes across zones, so pods may move to nodes in any zone (ADR-0026).
   */
  zoneBoundVolumes: z.boolean().default(true),
});
export type OpenStackInfra = z.infer<typeof OpenStackInfraSchema>;

export const AwsInfraSchema = z.object({
  provider: z.literal('aws'),
  /** Stored credentials = AWSClusterStaticIdentity (FP-4, ADR-0002). */
  credentialRef: CredentialNameSchema,
  region: AwsRegionSchema,
  /** AMI ID (FP4-F-10 list). */
  image: z.string().regex(/^ami-[0-9a-f]{8,17}$/, 'An AMI ID like ami-0123456789abcdef0'),
  network: z
    .object({
      vpcCidr: CidrSchema.default('10.0.0.0/16'),
      /** Number of availability zones for subnets (CAPA availabilityZoneUsageLimit). */
      availabilityZoneCount: z.int().min(1).max(3).default(1),
    })
    .default({ vpcCidr: '10.0.0.0/16', availabilityZoneCount: 1 }),
  /** CAPA always needs a load balancer for the control plane endpoint. */
  apiServerLoadBalancer: z.literal(true).default(true),
  sshKeyName: z.string().trim().max(255).optional(),
  bastion: BastionSchema.optional(),
});
export type AwsInfra = z.infer<typeof AwsInfraSchema>;

/** Persistent disk types that boot any machine type (CAPG rootDeviceType, default pd-standard). */
export const GCP_ROOT_DISK_TYPES = ['pd-balanced', 'pd-ssd', 'pd-standard'] as const;

/** A public image of Google Cloud as self link, e.g. from an image family (FP25-F-04). */
export const GCP_IMAGE_PATTERN =
  /^projects\/[a-z][-a-z0-9]{4,61}[a-z0-9]\/global\/images\/[a-z][-a-z0-9]{0,62}$/;
const GCP_IMAGE_MESSAGE = 'An image like projects/ubuntu-os-cloud/global/images/ubuntu-2404-…';

export const GcpInfraSchema = z.object({
  provider: z.literal('gcp'),
  /** Stored service account key, referenced as GCPCluster.spec.credentialsRef (FP25-F-02). */
  credentialRef: CredentialNameSchema,
  /** Project the cluster is created in; default: the project of the credential. */
  project: z.string().regex(/^[a-z][-a-z0-9]{4,28}[a-z0-9]$/, 'A project ID like my-project-123'),
  region: GcpRegionSchema,
  /** One zone for all machines; empty: CAPG spreads the control plane over the region's zones. */
  zone: z
    .string()
    .regex(/^[a-z]+-[a-z]+\d+-[a-z]$/, 'A zone like europe-west6-a')
    .optional(),
  image: z.string().regex(GCP_IMAGE_PATTERN, GCP_IMAGE_MESSAGE),
  /**
   * Service account of the control plane machines; CCM and CSI controller use it through the
   * metadata server (ADR-0023). Default: the account of the credential. Empty: the project's
   * default compute account.
   */
  controlPlaneServiceAccount: z
    .email('A service account like name@project.iam.gserviceaccount.com')
    .optional(),
  /** Dedicated VPC per cluster with one subnet; CAPG adds Cloud NAT and removes both. */
  network: z
    .object({ nodeCidr: CidrSchema.default('10.6.0.0/24') })
    .default({ nodeCidr: '10.6.0.0/24' }),
  /** CAPG always creates a load balancer for the API server. */
  apiServerLoadBalancer: z.literal(true).default(true),
});
export type GcpInfra = z.infer<typeof GcpInfraSchema>;

/** A Proxmox VE template, by VMID (FP31-F-05). */
export const PROXMOX_TEMPLATE_PATTERN = /^\d{3,9}$/;
const PROXMOX_TEMPLATE_MESSAGE = 'A template VMID like 7112';
const ProxmoxNameSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][-A-Za-z0-9._]{0,62}$/, 'A Proxmox VE name like pve1 or local-zfs');

export const ProxmoxInfraSchema = z.object({
  provider: z.literal('proxmox'),
  /** Stored API token; every cluster gets its own copy of the Secret (FP31-F-09). */
  credentialRef: CredentialNameSchema,
  /** Node the template lives on; VMs are cloned there (CAPMOX sourceNode). */
  sourceNode: ProxmoxNameSchema,
  /** Nodes VMs may be placed on (CAPMOX allowedNodes); default: the source node. */
  allowedNodes: z.array(ProxmoxNameSchema).max(32).optional(),
  /** VM template, cloned for every machine (CAPMOX templateID). */
  image: z.string().regex(PROXMOX_TEMPLATE_PATTERN, PROXMOX_TEMPLATE_MESSAGE),
  /** Storage of the cloned disks (full clone). */
  storage: ProxmoxNameSchema,
  /** Disk of the template with the root file system; grown to the root disk size. */
  bootDisk: z
    .string()
    .regex(/^(scsi|virtio|sata|ide)\d{1,2}$/, 'A disk like scsi0 or virtio0')
    .default('scsi0'),
  bridge: ProxmoxNameSchema.default('vmbr0'),
  network: z.object({
    /** Network of the bridge, e.g. 10.20.0.0/24; its prefix goes to the nodes. */
    nodeCidr: CidrSchema,
    gateway: z.ipv4('An IPv4 address'),
    /** Node addresses of this cluster: addresses, ranges (a-b) or networks; no DHCP. */
    addresses: z
      .array(
        z
          .string()
          .trim()
          .refine(
            (v) => !!parseIpv4Range(v),
            'An address, a range like 10.0.0.5-10.0.0.9 or a network',
          ),
      )
      .min(1, 'At least one address range')
      .max(16),
    dnsNameservers: z.array(z.ipv4()).min(1).max(5).default(['1.1.1.1', '8.8.8.8']),
    /**
     * Addresses for Services of type LoadBalancer, announced by kube-vip (FP32-F-01); like the
     * node addresses. Unset: no LoadBalancer Services.
     */
    loadBalancerAddresses: z
      .array(
        z
          .string()
          .trim()
          .refine(
            (v) => !!parseIpv4Range(v),
            'An address, a range like 10.0.0.5-10.0.0.9 or a network',
          ),
      )
      .max(16)
      .optional(),
  }),
  /** Virtual IP of the API server, held by kube-vip (FP31-F-07). */
  apiEndpoint: z.ipv4('An IPv4 address'),
  /** VM IDs of the cluster's machines (CAPMOX vmIDRange); default: the next free ones. */
  vmIdRange: z
    .object({ start: z.int().min(100).max(999_999_999), end: z.int().min(100).max(999_999_999) })
    .refine((r) => r.end >= r.start, 'The end must not be below the start')
    .optional(),
  /**
   * Memory CAPMOX may place on a node, in percent of its memory, counting the configured memory
   * of all VMs, stopped ones included (schedulerHints.memoryAdjustment; 0: no check). Off by
   * default: stopped VMs made the check refuse VMs on hosts with plenty of free memory, and
   * CAPMOX does not retry a refused machine (FP-31 live test).
   */
  memoryAdjustment: z.int().min(0).max(1000).default(0),
});
export type ProxmoxInfra = z.infer<typeof ProxmoxInfraSchema>;

/**
 * FP-24, ADR-0034: the control plane runs as k0smotron pods in a host cluster of the app, in the
 * same namespace; only the workers are machines.
 */
export const HostedControlPlaneSchema = z.object({
  /** Name of the host cluster, a cluster of the app marked as host (FP24-F-01). */
  host: dnsLabel(40, 'Host cluster'),
  /** etcd volume per control plane replica, in GiB. */
  etcdVolumeGiB: z.int().min(1).max(100).default(1),
});
export type HostedControlPlane = z.infer<typeof HostedControlPlaneSchema>;
/** FP24-F-01: marks a cluster as host for hosted control planes (value "true"). */
export const HOST_LABEL = 'capi-navigator.io/hcp-host';
/** FP-24: on a tenant's Cluster (label) and infrastructure cluster (annotation): its host. */
export const HOSTED_ON_LABEL = 'capi-navigator.io/hosted-on';

export const InfrastructureSchema = z.discriminatedUnion('provider', [
  OpenStackInfraSchema,
  AwsInfraSchema,
  GcpInfraSchema,
  ProxmoxInfraSchema,
]);
export type Infrastructure = z.infer<typeof InfrastructureSchema>;

export const KubernetesFlavorSchema = z.enum(['rke2', 'k0s', 'kubeadm']);
export type KubernetesFlavor = z.infer<typeof KubernetesFlavorSchema>;

/** Version format per available distribution. */
export const FLAVOR_VERSION_FORMATS: Partial<
  Record<z.infer<typeof KubernetesFlavorSchema>, { pattern: RegExp; example: string; name: string }>
> = {
  rke2: { pattern: /\+rke2r\d+$/, example: 'v1.35.9+rke2r1', name: 'RKE2' },
  k0s: { pattern: /\+k0s\.\d+$/, example: 'v1.35.8+k0s.1', name: 'k0s' },
  kubeadm: {
    pattern: /^v\d+\.\d+\.\d+$/,
    example: 'v1.35.9',
    name: 'kubeadm (upstream Kubernetes)',
  },
};

/**
 * FP29-F-12: binaries of one distribution version as OCI artifact in the internal registry,
 * pinned by the digests of its layers (one layer per file, digest = sha256 of the file).
 */
export const ArtifactPinSchema = z.object({
  version: z.string().regex(/^v\d+\.\d+\.\d+(\+[a-z0-9.]+)?$/),
  /** Repository in the internal registry, e.g. library/rke2-artifacts. */
  repository: z.string().max(255),
  files: z
    .array(
      z.object({
        name: z.string().regex(/^[A-Za-z0-9._-]+$/, 'A file name'),
        digest: z.string().regex(/^sha256:[a-f0-9]{64}$/, 'A sha256 digest'),
      }),
    )
    .min(1)
    .max(10),
});
export type ArtifactPin = z.infer<typeof ArtifactPinSchema>;

/**
 * FP29-F-11: nodes without internet. A copy of the connection's internal registry, so existing
 * clusters do not change with the connection, and the artifacts of the versions in use (the
 * control plane's and, during an upgrade, the workers'); the app resolves them for the preview.
 */
export const AirGappedSchema = z.object({
  registry: InternalRegistrySchema,
  artifacts: z.array(ArtifactPinSchema).max(2).default([]),
});
export type AirGapped = z.infer<typeof AirGappedSchema>;

/** SSH public keys of the nodes' default user, set in the wizard and as day-2 change (FP7-F-21). */
export const SshPublicKeysSchema = z
  .array(
    z
      .string()
      .trim()
      .regex(
        /^(ssh-(rsa|ed25519)|ecdsa-sha2-nistp\d+) [A-Za-z0-9+/=]+( .*)?$/,
        'An OpenSSH public key',
      ),
  )
  .max(20, 'At most 20 keys');

export const ClusterSpecSchema = z
  .object({
    name: dnsLabel(40, 'Cluster name'),
    namespace: dnsLabel(63, 'Namespace').default('default'),
    /** Set on the Cluster; used to assign Helm add-ons (FP-8). */
    labels: UserLabelsSchema.optional(),
    kubernetes: z.object({
      flavor: KubernetesFlavorSchema.default('rke2'),
      version: z.string().regex(/^v\d+\.\d+\.\d+(\+[a-z0-9.]+)?$/, 'A version like v1.35.9+rke2r1'),
      /**
       * During an upgrade the worker pools stay on this version until the control plane runs
       * the new one; the rollout controller then removes it (FP7-F-08).
       */
      workerVersion: z
        .string()
        .regex(/^v\d+\.\d+\.\d+(\+[a-z0-9.]+)?$/)
        .optional(),
      /**
       * FP29-F-16, ADR-0032: an upgrade with a new image keeps the worker pools on their image
       * until they follow, since a node's image must match its Kubernetes version; removed
       * together with workerVersion.
       */
      workerImage: z.string().trim().min(1).max(255).optional(),
      /**
       * Package repository instead of https://pkgs.k8s.io for distributions installed from
       * packages (kubeadm, FP10-F-09); the minor version path is appended, as on pkgs.k8s.io.
       */
      packageRepository: z.url({ protocol: /^https?$/ }).optional(),
      /** Base URL instead of https://github.com for the containerd and runc downloads (FP10-F-09). */
      binaryDownloads: z.url({ protocol: /^https?$/ }).optional(),
      podCidr: CidrSchema.default('10.42.0.0/16'),
      serviceCidr: CidrSchema.default('10.43.0.0/16'),
    }),
    topology: z.object({
      /** FP-24: "hosted" runs the control plane as pods in a host cluster (k0s only). */
      mode: z.enum(['standard', 'all-in-one', 'hosted']).default('standard'),
      /** Hosted mode: machineSize and image are unused, replicas is 1 or 3. */
      controlPlane: ControlPlaneSchema,
      workerPools: z.array(WorkerPoolSchema).max(10).default([]),
      hosted: HostedControlPlaneSchema.optional(),
    }),
    rollout: z
      .object({
        /** ISO timestamp; changing it rebuilds all nodes (FP-7). */
        rebuildRequestedAt: z.string().optional(),
        maxSurge: z.int().min(0).max(10).default(1),
        maxUnavailable: z.int().min(0).max(10).default(0),
      })
      .default({ maxSurge: 1, maxUnavailable: 0 }),
    addons: z
      .object({
        cloudControllerManager: z.boolean().default(true),
        csiDriver: z.boolean().default(true),
        /** kured: reboots nodes one at a time after OS updates (FP-9). */
        rebootDaemon: z.boolean().optional(),
        /**
         * CNI for distributions without a built-in one (kubeadm, FP10-F-04): Calico by default,
         * "none" to bring your own.
         */
        cni: z.enum(['calico', 'none']).optional(),
        /**
         * The CSI driver takes volume snapshots, for distributions that do not bring the snapshot
         * CRDs and controller themselves; they must then come from elsewhere, e.g. GitOps.
         */
        volumeSnapshots: z.boolean().optional(),
      })
      .default({ cloudControllerManager: true, csiDriver: true }),
    sshPublicKeys: SshPublicKeysSchema.default([]),
    infrastructure: InfrastructureSchema,
    /**
     * FP24-F-01: the cluster hosts the control planes of other clusters (label HOST_LABEL); it
     * needs a LoadBalancer (CCM, on Proxmox VE LoadBalancer addresses) and a CSI driver.
     */
    controlPlaneHost: z.boolean().optional(),
    /** FP-29: nodes pull images and binaries from an internal registry only. */
    airGapped: AirGappedSchema.optional(),
    /**
     * FP34-F-06: the cluster blueprint the cluster was created from; binds it to the blueprint
     * (FP34-F-07) and is written to the Cluster as annotation.
     */
    blueprint: dnsLabel(63, 'Blueprint name').optional(),
  })
  .superRefine((spec, ctx) => {
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message });

    const format = FLAVOR_VERSION_FORMATS[spec.kubernetes.flavor];
    if (!format) {
      issue(['kubernetes', 'flavor'], 'This Kubernetes distribution is not available');
    } else {
      for (const key of ['version', 'workerVersion'] as const) {
        const v = spec.kubernetes[key];
        if (v && !format.pattern.test(v)) {
          issue(['kubernetes', key], `A ${format.name} version like ${format.example}`);
        }
      }
    }

    const { mode, controlPlane, workerPools } = spec.topology;
    // FP26-F-01: all-in-one with 1, 3 or 5 nodes (the replicas schema allows only these).
    if (mode === 'all-in-one') {
      if (workerPools.length > 0)
        issue(['topology', 'workerPools'], 'All-in-one has no worker pools');
    } else if (workerPools.length === 0) {
      issue(['topology', 'workerPools'], 'Add at least one worker pool');
    }
    // FP24-F-02, FP24-F-03, ADR-0034.
    if (mode === 'hosted') {
      if (!spec.topology.hosted) issue(['topology', 'hosted', 'host'], 'Choose a host cluster');
      if (spec.kubernetes.flavor !== 'k0s')
        issue(['kubernetes', 'flavor'], 'Hosted control planes need k0s');
      if (controlPlane.replicas === 5)
        issue(
          ['topology', 'controlPlane', 'replicas'],
          'Hosted control planes have 1 or 3 replicas',
        );
      if (spec.infrastructure.provider === 'gcp')
        issue(
          ['topology', 'mode'],
          'Google Cloud cannot run workers of hosted control planes: CAPG always creates its own API load balancer',
        );
      if (spec.topology.hosted?.host === spec.name)
        issue(['topology', 'hosted', 'host'], 'A cluster cannot host itself');
    } else if (spec.topology.hosted) {
      issue(['topology', 'hosted'], 'Only hosted control planes have a host');
    }
    // FP24-F-01: a host gives its tenants a LoadBalancer and volumes for etcd.
    if (spec.controlPlaneHost) {
      const infra = spec.infrastructure;
      if (mode === 'hosted')
        issue(['controlPlaneHost'], 'A cluster with a hosted control plane cannot be a host');
      if (infra.provider === 'gcp')
        issue(['controlPlaneHost'], 'Google Cloud cannot run workers of hosted control planes');
      if (!spec.addons.csiDriver)
        issue(['addons', 'csiDriver'], 'A host needs the CSI driver for the etcd volumes');
      if (infra.provider === 'proxmox' && !infra.network.loadBalancerAddresses?.length)
        issue(
          ['infrastructure', 'network', 'loadBalancerAddresses'],
          'A host needs LoadBalancer addresses for the control planes of its tenants',
        );
      else if (infra.provider !== 'proxmox' && !spec.addons.cloudControllerManager)
        issue(
          ['addons', 'cloudControllerManager'],
          'A host needs the cloud controller manager for LoadBalancer Services',
        );
    }
    const seen = new Set<string>();
    workerPools.forEach((p, i) => {
      if (seen.has(p.name))
        issue(['topology', 'workerPools', i, 'name'], `Pool name "${p.name}" is used twice`);
      seen.add(p.name);
    });

    // Overlapping networks break routing inside the cluster (acceptance FP-5).
    const infra = spec.infrastructure;
    const nodeCidr =
      infra.provider !== 'aws'
        ? {
            path: ['infrastructure', 'network', 'nodeCidr'],
            cidr: infra.network.nodeCidr,
            label: 'node network',
          }
        : {
            path: ['infrastructure', 'network', 'vpcCidr'],
            cidr: infra.network.vpcCidr,
            label: 'VPC',
          };
    const nets = [
      { path: ['kubernetes', 'podCidr'], cidr: spec.kubernetes.podCidr, label: 'pod network' },
      {
        path: ['kubernetes', 'serviceCidr'],
        cidr: spec.kubernetes.serviceCidr,
        label: 'service network',
      },
      nodeCidr,
    ];
    for (let i = 0; i < nets.length; i++) {
      for (let j = i + 1; j < nets.length; j++) {
        if (cidrsOverlap(nets[i]!.cidr, nets[j]!.cidr)) {
          issue(nets[j]!.path, `Overlaps with the ${nets[i]!.label} (${nets[i]!.cidr})`);
        }
      }
    }

    // Per-group image overrides must match the provider's ID format; a hosted control plane has none.
    const groups = mode === 'hosted' ? workerPools : [spec.topology.controlPlane, ...workerPools];
    const groupPath = (i: number, field: string) =>
      mode === 'hosted'
        ? ['topology', 'workerPools', i, field]
        : i === 0
          ? ['topology', 'controlPlane', field]
          : ['topology', 'workerPools', i - 1, field];
    /** Why an image ID does not fit the provider's format, if it does not. */
    const imageProblem = (image: string): string | undefined => {
      const [ok, message] =
        infra.provider === 'openstack'
          ? [z.uuid().safeParse(image).success, 'An image ID (UUID)']
          : infra.provider === 'aws'
            ? [/^ami-[0-9a-f]{8,17}$/.test(image), 'An AMI ID like ami-0123456789abcdef0']
            : infra.provider === 'proxmox'
              ? [PROXMOX_TEMPLATE_PATTERN.test(image), PROXMOX_TEMPLATE_MESSAGE]
              : [GCP_IMAGE_PATTERN.test(image), GCP_IMAGE_MESSAGE];
      return ok ? undefined : message;
    };

    // FP5-F-19: root disk type.
    groups.forEach((g, i) => {
      if (!g.rootVolumeType) return;
      if (spec.infrastructure.provider === 'openstack' && !g.rootVolumeSizeGB) {
        issue(groupPath(i, 'rootVolumeType'), 'A volume type needs a root disk size');
      }
      if (
        spec.infrastructure.provider === 'aws' &&
        !(AWS_ROOT_VOLUME_TYPES as readonly string[]).includes(g.rootVolumeType)
      ) {
        issue(groupPath(i, 'rootVolumeType'), `One of ${AWS_ROOT_VOLUME_TYPES.join(', ')}`);
      }
      if (
        spec.infrastructure.provider === 'gcp' &&
        !(GCP_ROOT_DISK_TYPES as readonly string[]).includes(g.rootVolumeType)
      ) {
        issue(groupPath(i, 'rootVolumeType'), `One of ${GCP_ROOT_DISK_TYPES.join(', ')}`);
      }
    });

    groups.forEach((g, i) => {
      if (!g.image) return;
      const message = imageProblem(g.image);
      if (message) issue(groupPath(i, 'image'), message);
    });
    // FP29-F-16: the workers' image during an upgrade with a new image.
    if (spec.kubernetes.workerImage) {
      const message = imageProblem(spec.kubernetes.workerImage);
      if (message) issue(['kubernetes', 'workerImage'], message);
    }

    // FP31-F-08: addresses of a Proxmox VE cluster inside its network; the VIP outside the nodes.
    if (infra.provider === 'proxmox') {
      const net = infra.network;
      const path = ['infrastructure', 'network'];
      if (!ipv4RangeInCidr(net.gateway, net.nodeCidr)) {
        issue([...path, 'gateway'], `Outside the network ${net.nodeCidr}`);
      }
      net.addresses.forEach((a, i) => {
        if (!ipv4RangeInCidr(a, net.nodeCidr)) {
          issue([...path, 'addresses', i], `Outside the network ${net.nodeCidr}`);
        }
      });
      if (!ipv4RangeInCidr(infra.apiEndpoint, net.nodeCidr)) {
        issue(['infrastructure', 'apiEndpoint'], `Must be in the network ${net.nodeCidr}`);
      } else if (net.addresses.some((a) => ipv4RangesOverlap(a, infra.apiEndpoint))) {
        issue(['infrastructure', 'apiEndpoint'], 'Must not be one of the node addresses');
      }
      if (net.addresses.some((a) => ipv4RangesOverlap(a, net.gateway))) {
        issue([...path, 'addresses'], 'Must not contain the gateway');
      }
      // FP32-F-02: LoadBalancer addresses in the same network, apart from nodes, gateway and VIP.
      (net.loadBalancerAddresses ?? []).forEach((a, i) => {
        const at = [...path, 'loadBalancerAddresses', i];
        if (!ipv4RangeInCidr(a, net.nodeCidr)) {
          issue(at, `Outside the network ${net.nodeCidr}`);
        } else if (net.addresses.some((n) => ipv4RangesOverlap(n, a))) {
          issue(at, 'Must not overlap the node addresses');
        } else if (ipv4RangesOverlap(a, net.gateway) || ipv4RangesOverlap(a, infra.apiEndpoint)) {
          issue(at, 'Must not contain the gateway or the API virtual IP');
        }
      });
    }

    if (infra.provider === 'gcp' && infra.zone && !infra.zone.startsWith(`${infra.region}-`)) {
      issue(['infrastructure', 'zone'], `A zone of region ${infra.region}`);
    }

    // FP5-F-20: bastion host (OpenStack and AWS; CAPG has none).
    const bastion = 'bastion' in infra ? infra.bastion : undefined;
    if (bastion?.enabled && (infra.provider === 'openstack' || infra.provider === 'aws')) {
      const path = ['infrastructure', 'bastion'];
      if (!infra.sshKeyName) {
        issue(['infrastructure', 'sshKeyName'], 'The bastion needs an SSH key pair of the cloud');
      }
      if (spec.infrastructure.provider === 'openstack') {
        if (!bastion.machineSize) issue([...path, 'machineSize'], 'Required for the bastion');
        if (bastion.image && !z.uuid().safeParse(bastion.image).success) {
          issue([...path, 'image'], 'An image ID (UUID)');
        }
      } else {
        if (!bastion.allowedCidrs?.length) {
          issue([...path, 'allowedCidrs'], 'Add at least one network allowed to connect via SSH');
        }
        if (bastion.image && !/^ami-[0-9a-f]{8,17}$/.test(bastion.image)) {
          issue([...path, 'image'], 'An AMI ID like ami-0123456789abcdef0');
        }
      }
    }
    if (spec.infrastructure.provider === 'openstack' && bastion?.allowedCidrs?.length) {
      issue(
        ['infrastructure', 'bastion', 'allowedCidrs'],
        'OpenStack (CAPO) cannot restrict SSH to the bastion; remove the networks',
      );
    }

    if (
      spec.infrastructure.provider === 'openstack' &&
      !spec.infrastructure.apiServerLoadBalancer &&
      mode !== 'hosted' &&
      controlPlane.replicas > 1
    ) {
      issue(
        ['infrastructure', 'apiServerLoadBalancer'],
        'Several control plane nodes need the API load balancer',
      );
    }
  });

export type ClusterSpecInput = z.input<typeof ClusterSpecSchema>;
export type ClusterSpec = z.output<typeof ClusterSpecSchema>;

/** Annotation on the CAPI Cluster that stores the spec (FP5-F-07). */
export const CLUSTER_SPEC_ANNOTATION = 'capi-navigator.io/cluster-spec';

/** Annotation on the CAPI Cluster naming its cluster blueprint (FP34-F-06). */
export const BLUEPRINT_ANNOTATION = 'capi-navigator.io/blueprint';
