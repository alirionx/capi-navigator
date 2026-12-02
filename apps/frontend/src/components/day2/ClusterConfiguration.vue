<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  blueprintPoolLimits,
  ClusterBlueprintSpecSchema,
  CONTROL_PLANE_GROUP,
  day2Fields,
  day2Request,
  day2Values,
  distributionCatalog,
  FLAVOR_PLUGINS,
  INFRA_PLUGINS,
  SshPublicKeysSchema,
  upgradeProblem,
  type ClusterSpec,
  type ClusterStatus,
  type InfraValues,
  type LookupOption,
  type SpecChangeInput,
} from '@capi-navigator/shared';
import { useBlueprintsStore } from '../../stores/blueprints.js';
import { useClustersStore } from '../../stores/clusters.js';
import { useCredentialsStore } from '../../stores/credentials.js';
import ChangeDialog from '../ChangeDialog.vue';
import ErrorAlert from '../ErrorAlert.vue';
import CustomizationEditor from '../wizard/CustomizationEditor.vue';
import InfraFields from '../wizard/InfraFields.vue';
import MachineGroupEditor from '../wizard/MachineGroupEditor.vue';
import { imageNameMatchesVersion } from '../wizard/capi-image.js';
import { newerImage } from './newer-image.js';
import FieldHelp from '../FieldHelp.vue';

/**
 * Day-2 configuration of a managed cluster (FP-7): every change updates the stored spec and is
 * shown as preview (diff and replaced nodes) before it is applied.
 */
const props = defineProps<{
  connection: string;
  namespace: string;
  name: string;
  status: ClusterStatus;
  /**
   * FP34-F-07: blueprint the cluster is bound to; upgrade and reapply, and (FP40-F-10) workers and
   * machine sizes within the blueprint's limits. Shown to users with blueprints.manage only.
   */
  blueprint?: string;
}>();
const emit = defineEmits<{ changed: [] }>();
const { t } = useI18n();
const clusters = useClustersStore();
const credentials = useCredentialsStore();
const blueprints = useBlueprintsStore();

// ---- FP40-F-10: the limits of the blueprint as it is now ----
const blueprintsLoaded = ref(false);
watch(
  () => props.blueprint,
  (name) => {
    if (!name) return;
    blueprints
      .load()
      .catch(() => undefined)
      .finally(() => (blueprintsLoaded.value = true));
  },
  { immediate: true },
);
const blueprintSpec = computed(() => {
  const stored = blueprints.blueprints.find((b) => b.name === props.blueprint);
  const parsed = stored && ClusterBlueprintSpecSchema.safeParse(stored.spec);
  return parsed && parsed.success ? parsed.data : undefined;
});
const limitsOf = (pool: string) =>
  blueprintSpec.value ? blueprintPoolLimits(blueprintSpec.value, pool) : undefined;

const spec = ref<ClusterSpec | null>(null);
const error = ref<unknown>(null);
const sizes = ref<LookupOption[]>([]);
const images = ref<LookupOption[]>([]);
const volumeTypes = ref<LookupOption[]>([]);

async function load(): Promise<void> {
  error.value = null;
  try {
    spec.value = await clusters.getSpec(props.connection, props.namespace, props.name);
    void checkDrift();
    void loadLists();
  } catch (err) {
    error.value = err;
  }
}

// ---- drift (FP7-F-19): regenerate from the spec and compare with the cluster ----
const drift = ref<{ checking: boolean; objects: string[]; fields: string[] } | null>(null);
async function checkDrift(): Promise<void> {
  drift.value = { checking: true, objects: [], fields: [] };
  try {
    const p = await clusters.changePreview(props.connection, props.namespace, props.name, {
      type: 'reapply',
    });
    drift.value = {
      checking: false,
      objects: p.diffs.map((d) => `${d.kind} ${d.name}`),
      fields: p.drift.map(
        (d) => `${d.kind} ${d.name}: ${d.fields.join(', ')} (${d.managers.join(', ')})`,
      ),
    };
  } catch {
    drift.value = null;
  }
}

/** FP7-F-12: newer image of the same OS for a group. */
const suggestion = (g: Group) =>
  newerImage(g.image ?? spec.value?.infrastructure.image, images.value);
watch(() => [props.connection, props.namespace, props.name], load, { immediate: true });

/** Selection lists of the cluster's credentials (flavors / instance types, images, volume types). */
async function loadLists(): Promise<void> {
  const s = spec.value;
  if (!s || sizes.value.length) return;
  try {
    await credentials.load(props.connection);
    const c = credentials.credentials.find(
      (x) => x.provider === s.infrastructure.provider && x.name === s.infrastructure.credentialRef,
    );
    if (!c) return;
    const form = INFRA_PLUGINS[s.infrastructure.provider].form;
    // The region of the lookups is the plugin's region field (Proxmox VE: the source node).
    const infra = s.infrastructure as Record<string, unknown>;
    const regionValue = infra[form.regionField ?? 'region'];
    const region = typeof regionValue === 'string' ? regionValue : undefined;
    const machine = form.machine;
    const types = machine.rootVolume.types;
    const imageLookup = form.fields.find((f) => f.path === 'image')?.lookup ?? 'images';
    const [sz, im, vt] = await Promise.all([
      credentials.lookup(c, machine.sizeLookup, region),
      credentials.lookup(c, imageLookup, region),
      'lookup' in types
        ? credentials.lookup(c, types.lookup, region).catch(() => ({ options: [] }))
        : Promise.resolve({ options: types.options.map((v) => ({ value: v, label: v })) }),
    ]);
    sizes.value = sz.options;
    images.value = im.options;
    volumeTypes.value = vt.options;
  } catch {
    // lists are a convenience; the fields still accept typed values
  }
}

type Group =
  ClusterSpec['topology']['controlPlane'] | ClusterSpec['topology']['workerPools'][number];
const groups = computed(() => {
  const s = spec.value;
  if (!s) return [];
  return [
    // FP24-F-10: a hosted control plane runs as pods in its host and has no machines.
    ...(s.topology.mode === 'hosted'
      ? []
      : [
          {
            id: CONTROL_PLANE_GROUP,
            title: t('day2.controlPlane'),
            group: s.topology.controlPlane as Group,
            pool: false,
          },
        ]),
    ...s.topology.workerPools.map((p) => ({
      id: p.name,
      title: t('wizard.poolTitle', { name: p.name }),
      group: p as Group,
      pool: true,
    })),
  ];
});
const machinesOf = (id: string) =>
  props.status.machines.filter((m) =>
    id === CONTROL_PLANE_GROUP ? m.role === 'control-plane' : m.pool === id,
  );
const rolloutRunning = computed(
  () =>
    (props.status.controlPlane &&
      spec.value?.topology.mode !== 'hosted' &&
      props.status.machines.filter((m) => m.role === 'control-plane').length !==
        props.status.controlPlane.replicas) ||
    props.status.machineDeployments.some((md) => md.upToDate < md.replicas),
);

// ---- the change dialog ----
type Mode =
  | 'reapply'
  | 'cpScale'
  | 'scale'
  | 'size'
  | 'addPool'
  | 'removePool'
  | 'machine'
  | 'customization'
  | 'rebuild'
  | 'rollout'
  | 'upgrade'
  | 'infrastructure'
  | 'controlPlaneHost'
  | 'sshKeys';
const open = ref(false);
const mode = ref<Mode>('scale');
const target = ref('');
interface MachineForm {
  machineSize: string;
  image?: string;
  rootVolumeSizeGB?: number;
  rootVolumeType?: string;
}
interface Day2Form {
  replicas: number;
  ack: boolean;
  name: string;
  group: MachineForm;
  confirm: string;
  c: NonNullable<Group['customization']>;
  maxSurge: number;
  maxUnavailable: number;
  version: string;
  /** FP29-F-16: Cluster API image of the new version (air-gapped kubeadm). */
  upgradeImage: string;
  infra: InfraValues;
  /** FP7-F-21: one key per line. */
  sshKeys: string;
}
const emptyForm = (): Day2Form => ({
  replicas: 0,
  ack: false,
  name: '',
  group: { machineSize: '' },
  confirm: '',
  c: { files: [], preCommands: [], postCommands: [] },
  maxSurge: 1,
  maxUnavailable: 0,
  version: '',
  upgradeImage: '',
  infra: {},
  sshKeys: '',
});
const form = ref<Day2Form>(emptyForm());

function start(m: Mode, groupId = '', g?: Group): void {
  mode.value = m;
  target.value = groupId;
  const s = spec.value!;
  switch (m) {
    case 'reapply':
      form.value = emptyForm();
      break;
    case 'cpScale':
      form.value = { ...emptyForm(), replicas: s.topology.controlPlane.replicas, ack: false };
      break;
    case 'scale':
      form.value = { ...emptyForm(), replicas: (g as { replicas: number }).replicas };
      break;
    case 'size':
      form.value = { ...emptyForm(), group: { machineSize: g!.machineSize } };
      break;
    case 'addPool':
      form.value = {
        ...emptyForm(),
        name: '',
        replicas: 1,
        group: { machineSize: s.topology.workerPools[0]?.machineSize ?? '' },
      };
      break;
    case 'removePool':
      form.value = { ...emptyForm(), confirm: '' };
      break;
    case 'machine':
      form.value = {
        ...emptyForm(),
        group: {
          machineSize: g!.machineSize,
          image: g!.image,
          rootVolumeSizeGB: g!.rootVolumeSizeGB,
          rootVolumeType: g!.rootVolumeType,
        },
      };
      break;
    case 'customization':
      form.value = {
        ...emptyForm(),
        c: structuredClone(g!.customization ?? { files: [], preCommands: [], postCommands: [] }),
      };
      break;
    case 'rebuild':
      form.value = { ...emptyForm() };
      break;
    case 'rollout': {
      const r =
        (g as { rollout?: { maxSurge: number; maxUnavailable: number } }).rollout ?? s.rollout;
      form.value = { ...emptyForm(), maxSurge: r.maxSurge, maxUnavailable: r.maxUnavailable };
      break;
    }
    case 'upgrade':
      form.value = { ...emptyForm(), version: upgradeTargets.value[0]?.value ?? '' };
      if (upgradeNeedsImage.value) void loadLists();
      break;
    case 'infrastructure':
      form.value = { ...emptyForm(), infra: { ...storedInfra.value } };
      break;
    case 'controlPlaneHost':
      form.value = emptyForm();
      break;
    case 'sshKeys':
      form.value = { ...emptyForm(), sshKeys: s.sshPublicKeys.join('\n') };
      break;
  }
  if (m === 'machine' || m === 'addPool' || m === 'size') void loadLists();
  open.value = true;
}

/** FP29-F-16, ADR-0032: air-gapped kubeadm upgrades take the Cluster API image of the new version. */
const upgradeNeedsImage = computed(
  () => !!spec.value?.airGapped && spec.value.kubernetes.flavor === 'kubeadm',
);
const upgradeImageName = computed(
  () =>
    images.value.find((o) => o.value === form.value.upgradeImage)?.label ?? form.value.upgradeImage,
);

const upgradeTargets = computed(() => {
  const s = spec.value;
  if (!s) return [];
  const cat = distributionCatalog(s.kubernetes.flavor);
  return (cat?.versions ?? [])
    .filter((v) => !upgradeProblem(s.kubernetes.version, v.version))
    .map((v) => ({
      value: v.version,
      title: `${v.version}${v.untested ? ` (${t('wizard.untested')})` : ''}`,
    }));
});

const change = computed<SpecChangeInput | null>(() => {
  const f = form.value;
  switch (mode.value) {
    case 'reapply':
      return { type: 'reapply' };
    case 'cpScale':
      return { type: 'scaleControlPlane', replicas: f.replicas as 1 | 3 | 5 };
    case 'scale':
      return { type: 'scale', pool: target.value, replicas: Number(f.replicas) };
    case 'addPool':
      return {
        type: 'addPool',
        pool: {
          name: f.name.trim(),
          replicas: Number(f.replicas),
          machineSize: f.group.machineSize,
          ...(f.group.image ? { image: f.group.image } : {}),
          ...(f.group.rootVolumeSizeGB
            ? { rootVolumeSizeGB: Number(f.group.rootVolumeSizeGB) }
            : {}),
          ...(f.group.rootVolumeType ? { rootVolumeType: f.group.rootVolumeType } : {}),
        },
      };
    case 'removePool':
      return { type: 'removePool', pool: target.value };
    // FP40-F-10: only the size, as the blueprint allows nothing else.
    case 'size':
      return { type: 'machine', group: target.value, machineSize: f.group.machineSize };
    case 'machine':
      return {
        type: 'machine',
        group: target.value,
        machineSize: f.group.machineSize,
        ...(f.group.image ? { image: f.group.image } : {}),
        ...(f.group.rootVolumeSizeGB ? { rootVolumeSizeGB: Number(f.group.rootVolumeSizeGB) } : {}),
        ...(f.group.rootVolumeType ? { rootVolumeType: f.group.rootVolumeType } : {}),
      };
    case 'customization':
      return { type: 'customization', group: target.value, customization: f.c };
    case 'rebuild':
      return { type: 'rebuild', group: target.value };
    case 'rollout':
      return {
        type: 'rolloutSettings',
        pool: target.value,
        settings: { maxSurge: Number(f.maxSurge), maxUnavailable: Number(f.maxUnavailable) },
      };
    case 'upgrade':
      if (!f.version || (upgradeNeedsImage.value && !f.upgradeImage)) return null;
      return {
        type: 'upgrade',
        version: f.version,
        ...(upgradeNeedsImage.value ? { image: f.upgradeImage } : {}),
      };
    case 'infrastructure':
      return { type: 'infrastructure', values: day2Request(infraForm.value!, f.infra) };
    case 'controlPlaneHost':
      return { type: 'controlPlaneHost', enabled: !spec.value?.controlPlaneHost };
    case 'sshKeys':
      return { type: 'sshKeys', keys: keyLines(f.sshKeys) };
  }
  return null;
});

const valid = computed(() => {
  const f = form.value;
  const s = spec.value;
  if (!s || !change.value) return false;
  switch (mode.value) {
    case 'cpScale':
      return (
        f.replicas !== s.topology.controlPlane.replicas &&
        (f.replicas > s.topology.controlPlane.replicas || f.ack)
      );
    case 'scale': {
      const n = Number(f.replicas);
      const limits = props.blueprint ? limitsOf(target.value)?.workers : undefined;
      return (
        f.replicas !== ('' as unknown) &&
        Number.isInteger(n) &&
        n >= (limits?.min ?? 0) &&
        n <= (limits?.max ?? 100)
      );
    }
    case 'size': {
      const current = groups.value.find((x) => x.id === target.value)?.group.machineSize;
      return (
        f.group.machineSize !== current &&
        !!limitsOf(target.value)?.sizes?.includes(f.group.machineSize)
      );
    }
    case 'addPool':
      return /^[a-z0-9]([-a-z0-9]{0,10}[a-z0-9])?$/.test(f.name.trim()) && !!f.group.machineSize;
    case 'removePool':
      return f.confirm === target.value;
    case 'rollout':
      return Number(f.maxSurge) + Number(f.maxUnavailable) > 0;
    case 'sshKeys':
      return (
        !sshKeyErrors.value.length &&
        JSON.stringify(keyLines(f.sshKeys)) !== JSON.stringify(s.sshPublicKeys)
      );
    case 'infrastructure':
      return (
        JSON.stringify(day2Request(infraForm.value!, f.infra)) !==
        JSON.stringify(day2Request(infraForm.value!, storedInfra.value))
      );
    default:
      return true;
  }
});

const title = computed(() =>
  mode.value === 'controlPlaneHost'
    ? t(spec.value?.controlPlaneHost ? 'day2.title.hostOff' : 'day2.title.hostOn')
    : t(`day2.title.${mode.value}`, { group: target.value }),
);
const preview = () =>
  clusters.changePreview(props.connection, props.namespace, props.name, change.value!);
const apply = async (takeOver: boolean) => {
  await clusters.applyChange(
    props.connection,
    props.namespace,
    props.name,
    change.value!,
    takeOver,
  );
  await load();
  emit('changed');
};

/** Opens the size & image dialog with the suggested newer image. */
function useNewerImage(groupId: string, g: Group, image: string): void {
  start('machine', groupId, g);
  form.value.group.image = image;
}

const rolloutOf = (g: Group) =>
  ('rollout' in g && g.rollout ? g.rollout : spec.value!.rollout) as Record<string, unknown>;
const custSummary = (g: Group) => {
  const c = g.customization;
  if (!c) return t('day2.none');
  return t('day2.custSummary', {
    files: c.files.length,
    commands: c.preCommands.length + c.postCommands.length,
  });
};
const shortImage = (id?: string) =>
  id ? (id.length > 20 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id) : t('day2.clusterImage');
const provider = computed(() => spec.value?.infrastructure.provider);

// ---- FP7-F-21: SSH keys, checked with the schema of the change (hard rule 2) ----
const keyLines = (text: string) =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
const sshKeyErrors = computed(() => {
  const r = SshPublicKeysSchema.safeParse(keyLines(form.value.sshKeys));
  return r.success
    ? []
    : r.error.issues.map((i) =>
        typeof i.path[0] === 'number'
          ? `${t('day2.sshKeyLine', { n: i.path[0] + 1 })}: ${i.message}`
          : i.message,
      );
});
/** A key shortened for the card: type, end of the key and comment. */
const shortKey = (key: string) => {
  const [type, body = '', ...comment] = key.split(' ');
  return `${type} …${body.slice(-12)}${comment.length ? ` ${comment.join(' ')}` : ''}`;
};
/** Machine sizes with the names of the credential's list where known. */
const sizeItems = (choices: string[]) =>
  choices.map((v) => ({ value: v, title: sizes.value.find((o) => o.value === v)?.label ?? v }));

// ---- infrastructure settings (FP-33): the fields the plugin declares as changeable ----
const infraPlugin = computed(() =>
  spec.value ? INFRA_PLUGINS[spec.value.infrastructure.provider] : undefined,
);
const infraForm = computed(() => {
  const form = infraPlugin.value?.form;
  // One field per row: the dialog is narrower than the wizard.
  return form
    ? { ...form, fields: day2Fields(form).map((f) => ({ ...f, cols: 12 })), notes: [] }
    : undefined;
});
const storedInfra = computed<InfraValues>(() =>
  infraForm.value
    ? day2Values(infraForm.value, spec.value!.infrastructure as Record<string, unknown>)
    : {},
);
const infraNotes = computed(() =>
  (infraForm.value?.fields ?? [])
    .filter((f) => f.day2?.note)
    .map((f) => t(f.day2!.note!, { label: t(f.label) })),
);
</script>

<template>
  <div data-testid="cluster-configuration">
    <ErrorAlert v-if="error" :error="error" class="mb-3" />
    <v-progress-linear v-if="!spec && !error" indeterminate />
    <template v-if="spec">
      <v-alert v-if="rolloutRunning" type="info" variant="tonal" density="compact" class="mb-3">{{
        t('day2.rolloutRunning')
      }}</v-alert>

      <!-- Kubernetes version -->
      <v-alert
        v-if="blueprint"
        type="info"
        variant="tonal"
        density="compact"
        class="mb-3"
        data-testid="day2-blueprint"
        >{{ t('blueprints.boundHint', { blueprint }) }}</v-alert
      >
      <v-card border class="mb-4" data-testid="day2-kubernetes">
        <v-card-item
          :title="t('day2.kubernetes')"
          :subtitle="`${spec.kubernetes.flavor} · ${spec.kubernetes.version}`"
        >
          <template #append>
            <v-btn
              variant="tonal"
              prepend-icon="mdi-arrow-up-bold-circle-outline"
              :disabled="!upgradeTargets.length || !!spec.kubernetes.workerVersion"
              data-testid="day2-upgrade"
              @click="start('upgrade')"
              >{{ t('day2.upgrade') }}</v-btn
            >
          </template>
        </v-card-item>
        <v-card-text v-if="spec.kubernetes.workerVersion">
          <v-alert type="info" variant="tonal" density="compact">{{
            t('day2.upgradeRunning', {
              version: spec.kubernetes.version,
              worker: spec.kubernetes.workerVersion,
            })
          }}</v-alert>
        </v-card-text>
      </v-card>

      <!-- Infrastructure settings (FP-33) -->
      <v-card
        v-if="!blueprint && infraForm?.fields.length"
        border
        class="mb-4"
        data-testid="day2-infra"
      >
        <v-card-item
          :title="t('day2.infrastructure')"
          :subtitle="t('day2.infraSubtitle', { kind: infraPlugin!.infraClusterKind })"
        >
          <template #append>
            <v-btn
              variant="tonal"
              prepend-icon="mdi-tune"
              data-testid="day2-infra-change"
              @click="start('infrastructure')"
              >{{ t('day2.infraChange') }}</v-btn
            >
          </template>
        </v-card-item>
        <v-card-text>
          <v-table density="compact">
            <tbody>
              <tr v-for="f in infraForm.fields" :key="f.path">
                <td class="text-medium-emphasis" style="width: 14rem">{{ t(f.label) }}</td>
                <td>{{ storedInfra[f.path] === '' ? '–' : storedInfra[f.path] }}</td>
              </tr>
            </tbody>
          </v-table>
        </v-card-text>
      </v-card>

      <!-- FP24-F-01: host for hosted control planes -->
      <v-card
        v-if="!blueprint && spec.topology.mode !== 'hosted' && !!infraPlugin?.hosted"
        border
        class="mb-4"
        data-testid="day2-host"
      >
        <v-card-item
          :title="t('day2.host')"
          :subtitle="spec.controlPlaneHost ? t('day2.hostOn') : t('day2.hostOff')"
        >
          <template #append>
            <FieldHelp :text="t('wizard.controlPlaneHostHint')" class="mr-2" />
            <v-btn
              variant="tonal"
              :prepend-icon="spec.controlPlaneHost ? 'mdi-close' : 'mdi-server-network'"
              data-testid="day2-host-toggle"
              @click="start('controlPlaneHost')"
              >{{ spec.controlPlaneHost ? t('day2.hostDisable') : t('day2.hostEnable') }}</v-btn
            >
          </template>
        </v-card-item>
      </v-card>

      <!-- Drift (FP7-F-19) -->
      <v-card border class="mb-4" data-testid="day2-drift">
        <v-card-item :title="t('day2.drift')">
          <template #append>
            <v-chip
              v-if="drift"
              size="small"
              variant="tonal"
              :color="
                drift.checking
                  ? 'grey'
                  : drift.objects.length || drift.fields.length
                    ? 'warning'
                    : 'success'
              "
              data-testid="day2-drift-state"
              >{{
                drift.checking
                  ? t('day2.driftChecking')
                  : drift.objects.length || drift.fields.length
                    ? t('day2.driftFound', { n: drift.objects.length })
                    : t('day2.noDrift')
              }}</v-chip
            >
            <v-btn
              size="small"
              variant="tonal"
              class="ml-2"
              prepend-icon="mdi-backup-restore"
              data-testid="day2-reapply"
              @click="start('reapply')"
              >{{ t('day2.reapply') }}</v-btn
            >
          </template>
        </v-card-item>
        <v-card-text
          v-if="drift && !drift.checking && (drift.objects.length || drift.fields.length)"
        >
          <div class="text-body-medium mb-1">{{ t('day2.driftExplain') }}</div>
          <div v-for="o in drift.fields" :key="o" class="text-body-small font-monospace">
            {{ o }}
          </div>
          <div v-for="o in drift.objects" :key="o" class="text-body-small">{{ o }}</div>
        </v-card-text>
      </v-card>

      <!-- FP7-F-21: SSH keys of the nodes -->
      <v-card border class="mb-4" data-testid="day2-ssh-keys">
        <v-card-item
          :title="t('day2.sshKeys')"
          :subtitle="t('day2.sshKeysCount', { n: spec.sshPublicKeys.length })"
        >
          <template #append>
            <v-btn
              v-if="!blueprint"
              variant="tonal"
              prepend-icon="mdi-key-variant"
              data-testid="day2-ssh-keys-change"
              @click="start('sshKeys')"
              >{{ t('day2.sshKeysChange') }}</v-btn
            >
          </template>
        </v-card-item>
        <v-card-text v-if="spec.sshPublicKeys.length">
          <div
            v-for="k in spec.sshPublicKeys"
            :key="k"
            class="text-body-small font-monospace"
            :title="k"
          >
            {{ shortKey(k) }}
          </div>
        </v-card-text>
      </v-card>

      <!-- FP40-F-10: workers and sizes within the limits of the blueprint -->
      <template v-if="blueprint">
        <v-alert
          v-if="blueprintsLoaded && !blueprintSpec"
          type="warning"
          variant="tonal"
          density="compact"
          class="mb-3"
          data-testid="day2-blueprint-gone"
          >{{ t('day2.blueprintGone', { blueprint }) }}</v-alert
        >
        <v-row v-else-if="spec.topology.workerPools.length">
          <v-col v-for="p in spec.topology.workerPools" :key="p.name" cols="12" md="6">
            <v-card border class="fill-height" :data-testid="`day2-blueprint-pool-${p.name}`">
              <v-card-item
                :title="t('wizard.poolTitle', { name: p.name })"
                :subtitle="t('day2.nodes', { n: p.replicas, running: machinesOf(p.name).length })"
              />
              <v-card-text>
                <v-table density="compact" class="mb-3">
                  <tbody>
                    <tr>
                      <td class="text-medium-emphasis" style="width: 10rem">
                        {{ t('order.workers') }}
                      </td>
                      <td>
                        {{ p.replicas }}
                        <span class="text-medium-emphasis">{{
                          limitsOf(p.name)?.workers
                            ? `(${t('order.limits', limitsOf(p.name)!.workers!)})`
                            : `(${t('day2.blueprintFixed')})`
                        }}</span>
                      </td>
                    </tr>
                    <tr>
                      <td class="text-medium-emphasis">{{ t('infra.size') }}</td>
                      <td>
                        {{ p.machineSize }}
                        <span v-if="!limitsOf(p.name)?.sizes" class="text-medium-emphasis"
                          >({{ t('day2.blueprintFixed') }})</span
                        >
                      </td>
                    </tr>
                  </tbody>
                </v-table>
                <div class="d-flex flex-wrap ga-2">
                  <v-btn
                    v-if="limitsOf(p.name)?.workers"
                    size="small"
                    variant="tonal"
                    prepend-icon="mdi-arrow-expand-vertical"
                    :data-testid="`day2-scale-${p.name}`"
                    @click="start('scale', p.name, p)"
                    >{{ t('changes.scale') }}</v-btn
                  >
                  <v-btn
                    v-if="limitsOf(p.name)?.sizes"
                    size="small"
                    variant="tonal"
                    prepend-icon="mdi-server"
                    :data-testid="`day2-size-${p.name}`"
                    @click="start('size', p.name, p)"
                    >{{ t('day2.blueprintSize') }}</v-btn
                  >
                </div>
              </v-card-text>
            </v-card>
          </v-col>
        </v-row>
      </template>

      <!-- Groups -->
      <v-row v-if="!blueprint">
        <v-col v-for="g in groups" :key="g.id" cols="12" md="6">
          <v-card border class="fill-height" :data-testid="`day2-group-${g.id}`">
            <v-card-item
              :title="g.title"
              :subtitle="t('day2.nodes', { n: g.group.replicas, running: machinesOf(g.id).length })"
            />
            <v-card-text>
              <v-table density="compact" class="mb-3">
                <tbody>
                  <tr>
                    <td class="text-medium-emphasis" style="width: 10rem">{{ t('infra.size') }}</td>
                    <td>{{ g.group.machineSize }}</td>
                  </tr>
                  <tr>
                    <td class="text-medium-emphasis">{{ t('infra.image') }}</td>
                    <td class="font-monospace text-body-small" :title="g.group.image">
                      {{ shortImage(g.group.image) }}
                    </td>
                  </tr>
                  <tr>
                    <td class="text-medium-emphasis">{{ t('infra.rootDisk') }}</td>
                    <td>
                      {{
                        g.group.rootVolumeSizeGB
                          ? `${g.group.rootVolumeSizeGB} GB${g.group.rootVolumeType ? ` · ${g.group.rootVolumeType}` : ''}`
                          : t('infra.localDisk')
                      }}
                    </td>
                  </tr>
                  <tr>
                    <td class="text-medium-emphasis">{{ t('day2.customization') }}</td>
                    <td>{{ custSummary(g.group) }}</td>
                  </tr>
                  <tr v-if="g.pool">
                    <td class="text-medium-emphasis">{{ t('day2.rolloutSettings') }}</td>
                    <td>{{ t('day2.surge', rolloutOf(g.group)) }}</td>
                  </tr>
                </tbody>
              </v-table>
              <v-alert
                v-if="suggestion(g.group)"
                type="info"
                variant="tonal"
                density="compact"
                class="mb-3"
                :data-testid="`day2-newer-image-${g.id}`"
              >
                {{ t('day2.newerImage', { name: suggestion(g.group)!.label }) }}
                <v-btn
                  size="small"
                  variant="text"
                  class="ml-1"
                  @click="useNewerImage(g.id, g.group, suggestion(g.group)!.value)"
                  >{{ t('day2.useImage') }}</v-btn
                >
              </v-alert>
              <div class="d-flex flex-wrap ga-2">
                <v-btn
                  v-if="!g.pool"
                  size="small"
                  variant="tonal"
                  prepend-icon="mdi-arrow-expand-vertical"
                  data-testid="day2-cp-scale"
                  @click="start('cpScale')"
                  >{{ t('changes.scale') }}</v-btn
                >
                <v-btn
                  v-if="g.pool"
                  size="small"
                  variant="tonal"
                  prepend-icon="mdi-arrow-expand-vertical"
                  :data-testid="`day2-scale-${g.id}`"
                  @click="start('scale', g.id, g.group)"
                  >{{ t('changes.scale') }}</v-btn
                >
                <v-btn
                  size="small"
                  variant="tonal"
                  prepend-icon="mdi-server"
                  :data-testid="`day2-machine-${g.id}`"
                  @click="start('machine', g.id, g.group)"
                  >{{ t('day2.machine') }}</v-btn
                >
                <v-btn
                  size="small"
                  variant="tonal"
                  prepend-icon="mdi-script-text-outline"
                  :data-testid="`day2-customization-${g.id}`"
                  @click="start('customization', g.id, g.group)"
                  >{{ t('day2.customization') }}</v-btn
                >
                <v-btn
                  size="small"
                  variant="tonal"
                  prepend-icon="mdi-autorenew"
                  :data-testid="`day2-rebuild-${g.id}`"
                  @click="start('rebuild', g.id, g.group)"
                  >{{ t('day2.rebuild') }}</v-btn
                >
                <v-btn
                  v-if="g.pool"
                  size="small"
                  variant="tonal"
                  prepend-icon="mdi-tune-variant"
                  @click="start('rollout', g.id, g.group)"
                  >{{ t('day2.rolloutSettings') }}</v-btn
                >
                <v-btn
                  v-if="g.pool && spec.topology.workerPools.length > 1"
                  size="small"
                  variant="tonal"
                  color="error"
                  prepend-icon="mdi-delete-outline"
                  :data-testid="`day2-remove-${g.id}`"
                  @click="start('removePool', g.id, g.group)"
                  >{{ t('day2.removePool') }}</v-btn
                >
              </div>
            </v-card-text>
          </v-card>
        </v-col>
      </v-row>
      <v-btn
        v-if="!blueprint && spec.topology.mode !== 'all-in-one'"
        class="mt-4"
        variant="tonal"
        prepend-icon="mdi-plus"
        data-testid="day2-add-pool"
        @click="start('addPool')"
        >{{ t('wizard.addPool') }}</v-btn
      >

      <ChangeDialog v-model="open" :title="title" :valid="valid" :preview="preview" :apply="apply">
        <v-alert v-if="mode === 'reapply'" type="info" variant="tonal">{{
          t('day2.reapplyExplain')
        }}</v-alert>
        <v-alert v-else-if="mode === 'controlPlaneHost'" type="info" variant="tonal">{{
          spec.controlPlaneHost ? t('day2.hostOffExplain') : t('day2.hostOnExplain')
        }}</v-alert>
        <template v-else-if="mode === 'cpScale'">
          <div class="text-body-medium text-medium-emphasis mb-2">
            {{ t('wizard.cpNodes') }}
            <FieldHelp
              :text="
                t('wizard.cpHint', {
                  cp: FLAVOR_PLUGINS[spec?.kubernetes.flavor ?? 'rke2']?.controlPlaneResource.kind,
                })
              "
            />
          </div>
          <v-btn-toggle
            v-model="form.replicas"
            mandatory
            variant="outlined"
            density="comfortable"
            :aria-label="t('wizard.cpNodes')"
          >
            <v-btn :value="1">1</v-btn><v-btn :value="3">3</v-btn><v-btn :value="5">5</v-btn>
          </v-btn-toggle>
          <v-alert
            v-if="form.replicas < spec.topology.controlPlane.replicas"
            type="warning"
            variant="tonal"
            class="mt-3"
          >
            {{ t('day2.quorumWarning') }}
            <v-checkbox
              v-model="form.ack"
              :label="t('day2.quorumAck')"
              data-testid="day2-quorum-ack"
            />
          </v-alert>
        </template>
        <v-text-field
          v-else-if="mode === 'scale'"
          v-model.number="form.replicas"
          type="number"
          :min="blueprint ? limitsOf(target)?.workers?.min : 0"
          :max="blueprint ? limitsOf(target)?.workers?.max : undefined"
          :label="t('changes.replicas')"
          :suffix="
            blueprint && limitsOf(target)?.workers
              ? t('order.limits', limitsOf(target)!.workers!)
              : undefined
          "
          data-testid="day2-replicas"
        >
          <template #append-inner>
            <FieldHelp
              :text="
                blueprint && limitsOf(target)?.workers
                  ? t('day2.blueprintReplicasHint', {
                      ...limitsOf(target)!.workers!,
                      blueprint,
                      current: groups.find((x) => x.id === target)?.group.replicas ?? 0,
                    })
                  : t('changes.replicasHint', {
                      current: groups.find((x) => x.id === target)?.group.replicas ?? 0,
                    })
              "
            />
          </template>
        </v-text-field>
        <v-select
          v-else-if="mode === 'size'"
          v-model="form.group.machineSize"
          :items="sizeItems(limitsOf(target)?.sizes ?? [])"
          :label="t('order.size')"
          data-testid="day2-size"
        >
          <template #append-inner>
            <FieldHelp
              :text="
                t('day2.blueprintSizeHint', {
                  blueprint,
                  current: groups.find((x) => x.id === target)?.group.machineSize ?? '',
                  target: infraPlugin?.form.machine.target ?? '',
                })
              "
            />
          </template>
        </v-select>
        <template v-else-if="mode === 'addPool'">
          <div class="d-flex ga-3 mb-3">
            <v-text-field
              v-model="form.name"
              :label="t('wizard.poolName')"
              data-testid="day2-pool-name"
            >
              <template #append-inner>
                <FieldHelp :text="t('wizard.poolNameHint')" />
              </template>
            </v-text-field>
            <v-text-field
              v-model.number="form.replicas"
              type="number"
              min="0"
              :label="t('wizard.replicas')"
              style="max-width: 9rem"
            />
          </div>
          <MachineGroupEditor
            v-model="form.group"
            :provider="provider!"
            :sizes="sizes"
            :images="images"
            :volume-types="volumeTypes"
            role="worker"
          />
        </template>
        <template v-else-if="mode === 'removePool'">
          <v-alert type="warning" variant="tonal" class="mb-3">{{
            t('day2.removeWarning', { pool: target })
          }}</v-alert>
          <v-text-field
            v-model="form.confirm"
            :label="t('deletion.confirmLabel', { name: target })"
            autocomplete="off"
            data-testid="day2-remove-confirm"
          />
        </template>
        <template v-else-if="mode === 'machine'">
          <v-alert type="info" variant="tonal" density="compact" class="mb-3">{{
            t('day2.rebuildNote')
          }}</v-alert>
          <MachineGroupEditor
            v-model="form.group"
            :provider="provider!"
            :sizes="sizes"
            :images="images"
            :volume-types="volumeTypes"
            :role="target === 'control-plane' ? 'control-plane' : 'worker'"
          />
        </template>
        <template v-else-if="mode === 'customization'">
          <v-alert type="warning" variant="tonal" density="compact" class="mb-3">{{
            t('wizard.customWarning')
          }}</v-alert>
          <CustomizationEditor v-model="form.c" :flavor="spec?.kubernetes.flavor" />
        </template>
        <v-alert v-else-if="mode === 'rebuild'" type="info" variant="tonal">{{
          t('day2.rebuildExplain', { group: target })
        }}</v-alert>
        <div v-else-if="mode === 'rollout'" class="d-flex ga-3">
          <v-text-field
            v-model.number="form.maxSurge"
            type="number"
            min="0"
            max="10"
            label="maxSurge"
          >
            <template #append-inner>
              <FieldHelp :text="t('day2.maxSurgeHint')" />
            </template>
          </v-text-field>
          <v-text-field
            v-model.number="form.maxUnavailable"
            type="number"
            min="0"
            max="10"
            label="maxUnavailable"
          >
            <template #append-inner>
              <FieldHelp :text="t('day2.maxUnavailableHint')" />
            </template>
          </v-text-field>
        </div>
        <template v-else-if="mode === 'infrastructure'">
          <v-alert type="info" variant="tonal" density="compact" class="mb-2">
            <ul class="pl-4">
              <li v-for="n in infraNotes" :key="n">{{ n }}</li>
            </ul>
          </v-alert>
          <InfraFields v-model="form.infra" :form="infraForm!" :lists="{}" class="mt-2" />
        </template>
        <template v-else-if="mode === 'sshKeys'">
          <v-alert type="warning" variant="tonal" density="compact" class="mb-3">{{
            t('day2.sshKeysReplace')
          }}</v-alert>
          <v-textarea
            v-model="form.sshKeys"
            :label="t('day2.sshKeys')"
            :error-messages="sshKeyErrors"
            rows="5"
            auto-grow
            class="font-monospace"
            data-testid="day2-ssh-keys-input"
          >
            <template #append-inner>
              <FieldHelp :text="t('day2.sshKeysHint')" />
            </template>
          </v-textarea>
        </template>
        <template v-else-if="mode === 'upgrade'">
          <v-select
            v-model="form.version"
            :items="upgradeTargets"
            :label="t('day2.targetVersion')"
            data-testid="day2-version"
          >
            <template #append-inner>
              <FieldHelp :text="t('day2.upgradeHint', { current: spec.kubernetes.version })" />
            </template>
          </v-select>
          <template v-if="upgradeNeedsImage">
            <v-autocomplete
              v-model="form.upgradeImage"
              :items="images"
              item-title="label"
              item-value="value"
              :label="t('day2.upgradeImage')"
              class="mt-3"
              data-testid="day2-upgrade-image"
            >
              <template #append-inner>
                <FieldHelp :text="t('day2.upgradeImageHint', { version: form.version })" />
              </template>
            </v-autocomplete>
            <v-alert
              v-if="form.upgradeImage && !imageNameMatchesVersion(upgradeImageName, form.version)"
              type="warning"
              variant="tonal"
              density="compact"
              class="mt-2"
              data-testid="day2-upgrade-image-warning"
              >{{
                t('wizard.capiImageName', { image: upgradeImageName, version: form.version })
              }}</v-alert
            >
          </template>
          <v-alert type="info" variant="tonal" density="compact" class="mt-3">{{
            t('day2.upgradeOrder')
          }}</v-alert>
        </template>
      </ChangeDialog>
    </template>
  </div>
</template>
