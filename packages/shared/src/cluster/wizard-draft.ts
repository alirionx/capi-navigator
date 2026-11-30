import { distributionCatalog } from '../catalog/kubernetes-versions.js';
import type { InternalRegistry } from '../connections.js';
import { ADDON_PRESETS } from './addons.js';
import {
  bastionDraftFrom,
  infraFromValues,
  infraValuesFrom,
  initialInfraValues,
  type InfraValues,
} from './infra-form.js';
import {
  ClusterSpecSchema,
  type ClusterSpec,
  type ClusterSpecInput,
  type Infrastructure,
  type KubernetesFlavor,
  type MachineGroup,
  type NodeCustomization,
} from './spec.js';
import { FLAVOR_PLUGINS, INFRA_PLUGINS } from './transform.js';

/**
 * The cluster wizard's form state (FP-5) and its conversion to and from a cluster spec. The spec
 * is built here, not in the component, so that a spec can fill the wizard again without loss
 * (FP40-F-03): a blueprint's base spec is edited in the wizard.
 */

export type WizardCustomization = {
  files: NodeCustomization['files'];
  preCommands: string[];
  postCommands: string[];
};
export type WizardGroup = {
  machineSize: string;
  image?: string;
  rootVolumeSizeGB?: number;
  rootVolumeType?: string;
  customization: WizardCustomization;
};
export type WizardPool = WizardGroup & { name: string; replicas: number; nodeLabels: string[] };
export type WizardMode = 'standard' | 'all-in-one' | 'hosted';

export interface WizardDraft {
  name: string;
  namespace: string;
  /** Cluster labels as `key=value` lines. */
  labels: string[];
  /** FP9-F-06: RKE2, k0s or kubeadm; RKE2 by default. */
  flavor: KubernetesFlavor;
  version: string;
  provider: Infrastructure['provider'];
  credential: string;
  mode: WizardMode;
  /** FP-24: host cluster and etcd volume of a hosted control plane. */
  hostedHost: string;
  hostedEtcdGiB: number;
  /** FP24-F-01: this cluster hosts the control planes of others. */
  controlPlaneHost: boolean;
  /** FP5-F-19: mirror the control plane root disk to all worker pools. */
  sameRootDisk: boolean;
  cp: WizardGroup & { replicas: 1 | 3 | 5 };
  pools: WizardPool[];
  /** Infrastructure step per provider, from the plugins' form descriptions (FP25-F-05). */
  infra: Record<Infrastructure['provider'], InfraValues>;
  /** FP5-F-20: bastion host. */
  bastion: { enabled: boolean; machineSize: string; allowedCidrs: string[] };
  addons: { ccm: boolean; csi: boolean; reboot: boolean; snapshots: boolean };
  /** FP10-F-04: CNI preset for distributions without one; FP10-F-09: mirrors. */
  cni: boolean;
  packageRepository: string;
  binaryDownloads: string;
  podCidr: string;
  serviceCidr: string;
  /** One OpenSSH public key per line. */
  sshKeys: string;
  maxSurge: number;
  maxUnavailable: number;
  grantNamespace: boolean;
  /** FP29-F-11: off by default, also where the connection has an internal registry. */
  airGapped: boolean;
}

/** What the spec depends on beyond the draft. */
export interface WizardContext {
  /** FP29-F-11: the internal registry of the connection, if it has one. */
  registry?: InternalRegistry;
}

export const defaultWizardVersion = (flavor: KubernetesFlavor): string =>
  distributionCatalog(flavor)!.versions.find((v) => v.default)!.version;

const emptyCustomization = (): WizardCustomization => ({
  files: [],
  preCommands: [],
  postCommands: [],
});
const defaultPool = (): WizardPool => ({
  name: 'default',
  replicas: 2,
  machineSize: '',
  customization: emptyCustomization(),
  nodeLabels: [],
});
const allInfraValues = (): Record<Infrastructure['provider'], InfraValues> =>
  Object.fromEntries(
    Object.entries(INFRA_PLUGINS).map(([p, plugin]) => [p, initialInfraValues(plugin.form)]),
  ) as Record<Infrastructure['provider'], InfraValues>;

/** The draft of a new cluster. */
export function newWizardDraft(): WizardDraft {
  return {
    name: '',
    namespace: 'default',
    labels: [],
    flavor: 'rke2',
    version: defaultWizardVersion('rke2'),
    /** The first provider of the plugins (OpenStack). */
    provider: Object.keys(INFRA_PLUGINS)[0] as Infrastructure['provider'],
    credential: '',
    mode: 'standard',
    hostedHost: '',
    hostedEtcdGiB: 1,
    controlPlaneHost: false,
    sameRootDisk: false,
    cp: { replicas: 1, machineSize: '', customization: emptyCustomization() },
    pools: [defaultPool()],
    infra: allInfraValues(),
    bastion: { enabled: false, machineSize: '', allowedCidrs: [] },
    addons: { ccm: true, csi: true, reboot: false, snapshots: false },
    cni: true,
    packageRepository: '',
    binaryDownloads: '',
    podCidr: '10.42.0.0/16',
    serviceCidr: '10.43.0.0/16',
    sshKeys: '',
    maxSurge: 1,
    maxUnavailable: 0,
    grantNamespace: false,
    airGapped: false,
  };
}

/** The CSI preset of the provider can take snapshots (e.g. AWS EBS); it needs the snapshot CRDs. */
export const wizardSnapshotPreset = (draft: WizardDraft): boolean =>
  draft.addons.csi &&
  ADDON_PRESETS.some((p) => p.provider === draft.provider && p.kind === 'csi' && p.volumeSnapshots);

/** The snapshot switch is offered: the preset can snapshot, the distribution brings no CRDs. */
export const wizardSnapshotSwitch = (draft: WizardDraft): boolean =>
  wizardSnapshotPreset(draft) && !FLAVOR_PLUGINS[draft.flavor]?.volumeSnapshots;

/** FP29-F-11: air-gapped only with a registry and a distribution that supports it. */
export const wizardAirGapped = (draft: WizardDraft, ctx: WizardContext): boolean =>
  !!ctx.registry && !!FLAVOR_PLUGINS[draft.flavor]?.airGap && draft.airGapped;

/** Labels from `key=value` lines, as the wizard and the order form take them; none: undefined. */
export function labelsFromLines(list: string[]): Record<string, string> | undefined {
  const entries = list.map((l) => l.split('=')).filter(([k]) => k);
  return entries.length > 0
    ? Object.fromEntries(entries.map(([k, ...v]) => [k!.trim(), v.join('=').trim()]))
    : undefined;
}
const lines = (labels: Record<string, string> | undefined): string[] =>
  Object.entries(labels ?? {}).map(([k, v]) => `${k}=${v}`);

/** The cluster spec the wizard creates (FP5-F-02 validates it with the shared schema). */
export function specFromDraft(draft: WizardDraft, ctx: WizardContext = {}): ClusterSpecInput {
  const form = INFRA_PLUGINS[draft.provider].form;
  const flavor = FLAVOR_PLUGINS[draft.flavor];
  const group = (g: WizardGroup) => {
    const c = g.customization;
    const hasCustom = c.files.length + c.preCommands.length + c.postCommands.length > 0;
    return {
      machineSize: g.machineSize,
      ...(g.image ? { image: g.image } : {}),
      ...(g.rootVolumeSizeGB ? { rootVolumeSizeGB: Number(g.rootVolumeSizeGB) } : {}),
      ...(g.rootVolumeType && (!form.machine.rootVolume.typeNeedsSize || g.rootVolumeSizeGB)
        ? { rootVolumeType: g.rootVolumeType }
        : {}),
      ...(hasCustom ? { customization: c } : {}),
    };
  };
  return {
    name: draft.name.trim(),
    namespace: draft.namespace.trim(),
    ...(labelsFromLines(draft.labels) ? { labels: labelsFromLines(draft.labels) } : {}),
    kubernetes: {
      flavor: draft.flavor,
      version: draft.version,
      podCidr: draft.podCidr.trim(),
      serviceCidr: draft.serviceCidr.trim(),
      ...(flavor?.installsPackages && draft.packageRepository.trim()
        ? { packageRepository: draft.packageRepository.trim() }
        : {}),
      ...(flavor?.installsPackages && draft.binaryDownloads.trim()
        ? { binaryDownloads: draft.binaryDownloads.trim() }
        : {}),
    },
    topology: {
      mode: draft.mode,
      // FP-24: a hosted control plane has no machines; its size is unused.
      controlPlane:
        draft.mode === 'hosted'
          ? { machineSize: 'hosted', replicas: draft.cp.replicas }
          : { ...group(draft.cp), replicas: draft.cp.replicas },
      ...(draft.mode === 'hosted'
        ? { hosted: { host: draft.hostedHost, etcdVolumeGiB: Number(draft.hostedEtcdGiB) } }
        : {}),
      workerPools:
        draft.mode !== 'all-in-one'
          ? draft.pools.map((p) => ({
              ...group(p),
              name: p.name.trim(),
              replicas: Number(p.replicas),
              ...(labelsFromLines(p.nodeLabels)
                ? { nodeLabels: labelsFromLines(p.nodeLabels) }
                : {}),
            }))
          : [],
    },
    rollout: { maxSurge: Number(draft.maxSurge), maxUnavailable: Number(draft.maxUnavailable) },
    ...(draft.controlPlaneHost && draft.mode !== 'hosted' ? { controlPlaneHost: true } : {}),
    addons: {
      cloudControllerManager: draft.addons.ccm,
      csiDriver: draft.addons.csi,
      ...(draft.addons.reboot ? { rebootDaemon: true } : {}),
      ...(wizardSnapshotSwitch(draft) && draft.addons.snapshots ? { volumeSnapshots: true } : {}),
      ...(flavor?.needsCni && !draft.cni ? { cni: 'none' as const } : {}),
    },
    sshPublicKeys: draft.sshKeys
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean),
    ...(wizardAirGapped(draft, ctx)
      ? { airGapped: { registry: ctx.registry!, artifacts: [] } }
      : {}),
    infrastructure: infraFromValues(
      draft.provider,
      form,
      draft.infra[draft.provider],
      draft.credential,
      draft.bastion,
    ) as ClusterSpecInput['infrastructure'],
  };
}

const groupDraft = (g: MachineGroup): WizardGroup => ({
  machineSize: g.machineSize,
  ...(g.image ? { image: g.image } : {}),
  ...(g.rootVolumeSizeGB ? { rootVolumeSizeGB: g.rootVolumeSizeGB } : {}),
  ...(g.rootVolumeType ? { rootVolumeType: g.rootVolumeType } : {}),
  customization: g.customization ? structuredClone(g.customization) : emptyCustomization(),
});

/**
 * FP40-F-03: the wizard filled from a cluster spec. `wizardGaps` names what the wizard cannot
 * show; filling it from a spec with gaps would lose those values.
 */
export function draftFromSpec(input: ClusterSpecInput): WizardDraft {
  const spec = ClusterSpecSchema.parse(input);
  const infra = spec.infrastructure as unknown as Record<string, unknown>;
  const form = INFRA_PLUGINS[spec.infrastructure.provider].form;
  const draft = newWizardDraft();
  const { controlPlane, workerPools, hosted, mode } = spec.topology;
  return {
    ...draft,
    name: spec.name,
    namespace: spec.namespace,
    labels: lines(spec.labels),
    flavor: spec.kubernetes.flavor,
    version: spec.kubernetes.version,
    provider: spec.infrastructure.provider,
    credential: spec.infrastructure.credentialRef,
    mode,
    hostedHost: hosted?.host ?? '',
    hostedEtcdGiB: hosted?.etcdVolumeGiB ?? draft.hostedEtcdGiB,
    controlPlaneHost: !!spec.controlPlaneHost,
    cp: {
      ...(mode === 'hosted' ? draft.cp : groupDraft(controlPlane)),
      replicas: controlPlane.replicas,
    },
    // All-in-one clusters have no pools; the wizard keeps its default pool for a mode change.
    pools: workerPools.length
      ? workerPools.map((p) => ({
          ...groupDraft(p),
          name: p.name,
          replicas: p.replicas,
          nodeLabels: lines(p.nodeLabels),
        }))
      : draft.pools,
    infra: { ...draft.infra, [spec.infrastructure.provider]: infraValuesFrom(form, infra) },
    bastion: bastionDraftFrom(infra),
    addons: {
      ccm: spec.addons.cloudControllerManager,
      csi: spec.addons.csiDriver,
      reboot: !!spec.addons.rebootDaemon,
      snapshots: !!spec.addons.volumeSnapshots,
    },
    cni: spec.addons.cni !== 'none',
    packageRepository: spec.kubernetes.packageRepository ?? '',
    binaryDownloads: spec.kubernetes.binaryDownloads ?? '',
    podCidr: spec.kubernetes.podCidr,
    serviceCidr: spec.kubernetes.serviceCidr,
    sshKeys: spec.sshPublicKeys.join('\n'),
    maxSurge: spec.rollout.maxSurge,
    maxUnavailable: spec.rollout.maxUnavailable,
    airGapped: !!spec.airGapped,
  };
}

/**
 * A spec as a new cluster would get it: without what only a running cluster carries (rebuild
 * times, resolved air-gap artifacts, the blueprint binding) and without empty optional parts.
 */
function comparable(input: ClusterSpecInput): Record<string, unknown> {
  const spec = structuredClone(ClusterSpecSchema.parse(input)) as ClusterSpec;
  delete spec.blueprint;
  delete spec.rollout.rebuildRequestedAt;
  if (spec.airGapped) spec.airGapped.artifacts = [];
  // FP-24: the machine fields of a hosted control plane are unused.
  if (spec.topology.mode === 'hosted') {
    spec.topology.controlPlane = {
      machineSize: 'hosted',
      replicas: spec.topology.controlPlane.replicas,
    };
  }
  for (const g of [spec.topology.controlPlane, ...spec.topology.workerPools]) {
    delete g.rebuildRequestedAt;
    const c = g.customization;
    if (c && c.files.length + c.preCommands.length + c.postCommands.length === 0) {
      delete g.customization;
    }
  }
  const infra = spec.infrastructure as { bastion?: { enabled: boolean } };
  if (infra.bastion && !infra.bastion.enabled) delete infra.bastion;
  return spec as unknown as Record<string, unknown>;
}

function differences(a: unknown, b: unknown, path: string, out: string[]): void {
  if (a === b) return;
  const isObj = (v: unknown) => typeof v === 'object' && v !== null;
  if (!isObj(a) || !isObj(b) || Array.isArray(a) !== Array.isArray(b)) {
    out.push(path || '.');
    return;
  }
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  for (const k of [...new Set([...Object.keys(ra), ...Object.keys(rb)])].sort()) {
    differences(ra[k], rb[k], path ? `${path}.${k}` : k, out);
  }
}

/**
 * FP40-F-03: paths of the spec the wizard cannot show, found by filling the wizard from the spec
 * and building the spec again. Empty when the wizard can edit the spec without loss.
 */
export function wizardGaps(input: ClusterSpecInput): string[] {
  const spec = ClusterSpecSchema.parse(input);
  const again = specFromDraft(draftFromSpec(spec), {
    ...(spec.airGapped ? { registry: spec.airGapped.registry } : {}),
  });
  const parsed = ClusterSpecSchema.safeParse(again);
  if (!parsed.success) return parsed.error.issues.map((i) => i.path.join('.') || '.');
  const out: string[] = [];
  differences(comparable(spec), comparable(again), '', out);
  return out;
}
