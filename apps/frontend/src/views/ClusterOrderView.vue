<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import {
  blueprintScope,
  ClusterBlueprintSpecSchema,
  FLAVOR_PLUGINS,
  INFRA_PLUGINS,
  infraSummary,
  newOrderDraft,
  orderForm,
  orderIssues,
  orderRequest,
  type ClusterBlueprint,
  type ClusterBlueprintSpec,
  type OrderDraft,
} from '@capi-navigator/shared';
import { ApiError } from '../api/client.js';
import ErrorAlert from '../components/ErrorAlert.vue';
import FieldHelp from '../components/FieldHelp.vue';
import { useAuthStore } from '../stores/auth.js';
import { useBlueprintsStore } from '../stores/blueprints.js';
import { useConnectionsStore } from '../stores/connections.js';

/**
 * Clusters from blueprints in the UI (FP40-F-07 to F-09, ADR-0048): the blueprints the person may
 * order from, and the order form of one. The order applies without a preview, as through the API
 * (ADR-0035): the blueprint was reviewed when it was saved.
 */
const props = defineProps<{ blueprint?: string }>();
const { t } = useI18n();
const router = useRouter();
const auth = useAuthStore();
const connections = useConnectionsStore();
const store = useBlueprintsStore();

const loadError = ref<unknown>(null);
store.load().catch((err: unknown) => (loadError.value = err));

interface Entry {
  item: ClusterBlueprint;
  /** Parsed; null if the blueprint no longer fits the schema (cannot be ordered). */
  spec: ClusterBlueprintSpec | null;
  connection: string;
  namespace: string;
}

const PERMISSIONS = ['clusters.order', 'clusters.create'] as const;
/** FP40-F-07: blueprints the person may order from, by the scope of each (cosmetic; the API checks). */
const orderable = computed<Entry[]>(() =>
  store.blueprints
    .map((item) => {
      const parsed = ClusterBlueprintSpecSchema.safeParse(item.spec);
      return { item, spec: parsed.success ? parsed.data : null, ...blueprintScope(item.spec) };
    })
    .filter((e) =>
      auth.canAny([...PERMISSIONS], { connection: e.connection, namespace: e.namespace }),
    )
    .sort((a, b) =>
      (a.item.spec.displayName || a.item.name).localeCompare(
        b.item.spec.displayName || b.item.name,
      ),
    ),
);
const selected = computed(() => orderable.value.find((e) => e.item.name === props.blueprint));
const bp = computed(() => selected.value?.spec ?? null);
const form = computed(() => (bp.value ? orderForm(bp.value) : null));
const mayCustom = computed(() => auth.can('clusters.create'));

const summary = (e: Entry): string[] => {
  if (!e.spec) return [];
  const c = e.spec.cluster;
  return [
    INFRA_PLUGINS[c.infrastructure.provider].form.displayName,
    `${FLAVOR_PLUGINS[c.kubernetes.flavor]?.displayName ?? c.kubernetes.flavor} ${c.kubernetes.version}`,
    t('order.nodes', {
      cp: c.topology.mode === 'hosted' ? 0 : c.topology.controlPlane.replicas,
      workers: c.topology.workerPools.reduce((n, p) => n + p.replicas, 0),
    }),
  ];
};

// ---- order form (FP40-F-08) ----

const draft = reactive<OrderDraft>({ name: '', pools: {}, version: '', labels: [] });
const submitted = ref(false);
const ordering = ref(false);
const orderError = ref<unknown>(null);
const serverErrors = ref<Record<string, string[]>>({});

watch(
  bp,
  (spec) => {
    if (!spec) return;
    Object.assign(draft, newOrderDraft(spec));
    submitted.value = false;
    serverErrors.value = {};
    orderError.value = null;
  },
  { immediate: true },
);
// Messages of the API belong to the values they were given for.
watch(
  draft,
  () => {
    serverErrors.value = {};
  },
  { deep: true },
);

/** Same schema as the API (hard rule 2); the address pool is checked by the backend only. */
const issues = computed(() =>
  bp.value && props.blueprint ? orderIssues(props.blueprint, bp.value, draft) : {},
);
const fieldKeys = computed(() => [
  'name',
  'parameters.kubernetesVersion',
  ...(form.value?.pools ?? []).flatMap((p) => [
    `parameters.workerPools.${p.name}.replicas`,
    `parameters.workerPools.${p.name}.machineSize`,
  ]),
]);
function errorsOf(key: string): string[] {
  if (serverErrors.value[key]) return serverErrors.value[key];
  // An empty name is only an error once the person tried to order.
  if (key === 'name' && !draft.name.trim() && !submitted.value) return [];
  return issues.value[key] ?? [];
}
const labelErrors = computed(() =>
  Object.entries({ ...issues.value, ...serverErrors.value })
    .filter(([k]) => k === 'labels' || k.startsWith('labels.'))
    .flatMap(([k, m]) => m.map((msg) => (k === 'labels' ? msg : `${k.slice(7)}: ${msg}`))),
);
/** Problems no field shows, e.g. the address pool (FP34-F-14). */
const otherErrors = computed(() =>
  Object.entries({ ...issues.value, ...serverErrors.value })
    .filter(([k]) => !fieldKeys.value.includes(k) && k !== 'labels' && !k.startsWith('labels.'))
    .flatMap(([, m]) => m),
);
const valid = computed(() => Object.keys(issues.value).length === 0);

async function order(): Promise<void> {
  submitted.value = true;
  if (!bp.value || !selected.value || !valid.value) return;
  ordering.value = true;
  orderError.value = null;
  try {
    const created = await store.order(selected.value.item.name, orderRequest(bp.value, draft));
    // FP40-F-09: then the detail view, in the blueprint's management cluster.
    connections.setActive(selected.value.connection);
    await router.push({
      name: 'cluster',
      params: { namespace: created.namespace, name: created.name },
    });
  } catch (err) {
    if (err instanceof ApiError && err.fieldErrors) serverErrors.value = err.fieldErrors;
    orderError.value = err;
  } finally {
    ordering.value = false;
  }
}

// ---- what the blueprint fixes (read-only) ----

const fixed = computed(() => {
  const spec = bp.value;
  if (!spec || !selected.value) return null;
  const c = spec.cluster;
  const infra = infraSummary(c);
  const a = c.addons;
  return {
    rows: [
      [t('order.connection'), selected.value.connection],
      [t('order.namespace'), c.namespace],
      [
        t('order.provider'),
        `${INFRA_PLUGINS[c.infrastructure.provider].form.displayName} · ${c.infrastructure.credentialRef}`,
      ],
      ...infra.facts.map((f) => [f.label, f.value]),
      [t('order.distribution'), FLAVOR_PLUGINS[c.kubernetes.flavor]?.displayName ?? ''],
      ...(form.value?.versions ? [] : [[t('order.version'), c.kubernetes.version]]),
      [t('order.topology'), t(`order.mode.${c.topology.mode}`)],
      [
        t('order.controlPlane'),
        c.topology.mode === 'hosted'
          ? t('order.hostedControlPlane', { n: c.topology.controlPlane.replicas })
          : `${c.topology.controlPlane.replicas} × ${infra.groups[0]?.size ?? c.topology.controlPlane.machineSize}`,
      ],
    ] as [string, string][],
    addons: [
      ...(a.cloudControllerManager ? [t('order.addonCcm')] : []),
      ...(a.csiDriver ? [t('order.addonCsi')] : []),
      ...(a.rebootDaemon ? [t('order.addonReboot')] : []),
      ...(a.cni === 'calico' ? [t('order.addonCalico')] : []),
      ...(a.volumeSnapshots ? [t('order.addonSnapshots')] : []),
    ],
    labels: Object.entries(c.labels ?? {}).map(([k, v]) => `${k}=${v}`),
  };
});

const sizeTarget = computed(() => {
  const m = bp.value ? INFRA_PLUGINS[bp.value.cluster.infrastructure.provider].form.machine : null;
  return m ? { target: m.target, field: m.sizeField } : { target: '', field: '' };
});
</script>

<template>
  <v-container>
    <!-- List of the blueprints (FP40-F-07) -->
    <template v-if="!props.blueprint">
      <div class="d-flex align-center flex-wrap ga-3 mb-6">
        <div>
          <h1 class="page-title">{{ t('order.title') }}</h1>
          <p class="text-body-medium text-medium-emphasis mt-1">{{ t('order.subtitle') }}</p>
        </div>
        <v-spacer />
        <v-btn
          v-if="mayCustom"
          variant="outlined"
          prepend-icon="mdi-tune-variant"
          :to="{ name: 'cluster-new' }"
          data-testid="order-custom"
          >{{ t('order.custom') }}</v-btn
        >
      </div>
      <ErrorAlert v-if="loadError" :error="loadError" class="mb-4" />
      <v-progress-linear v-else-if="store.loading" indeterminate class="mb-4" />
      <v-alert
        v-else-if="!orderable.length"
        type="info"
        variant="tonal"
        :title="t('order.noneTitle')"
        data-testid="order-none"
      >
        {{ t('order.none') }}
      </v-alert>
      <v-row v-else>
        <v-col v-for="e in orderable" :key="e.item.name" cols="12" md="6" lg="4">
          <v-card
            border
            class="h-100 d-flex flex-column"
            :data-testid="`order-card-${e.item.name}`"
          >
            <v-card-item
              :title="e.item.spec.displayName || e.item.name"
              :subtitle="`${e.connection} / ${e.namespace}`"
            />
            <v-card-text class="flex-grow-1">
              <p v-if="e.item.spec.description" class="mb-3">{{ e.item.spec.description }}</p>
              <div class="d-flex flex-wrap ga-1">
                <v-chip v-for="s in summary(e)" :key="s" size="small" variant="tonal">{{
                  s
                }}</v-chip>
              </div>
              <v-alert
                v-if="!e.spec"
                type="warning"
                variant="tonal"
                density="compact"
                class="mt-3"
                >{{ t('order.invalid') }}</v-alert
              >
            </v-card-text>
            <v-card-actions>
              <v-spacer />
              <v-btn
                color="primary"
                variant="flat"
                :disabled="!e.spec"
                :to="{ name: 'cluster-order', params: { blueprint: e.item.name } }"
                :data-testid="`order-${e.item.name}`"
                >{{ t('order.choose') }}</v-btn
              >
            </v-card-actions>
          </v-card>
        </v-col>
      </v-row>
    </template>

    <!-- Order form (FP40-F-08, FP40-F-09) -->
    <template v-else>
      <div class="d-flex align-center flex-wrap ga-3 mb-6">
        <v-btn
          icon="mdi-arrow-left"
          variant="text"
          :to="{ name: 'cluster-order' }"
          :aria-label="t('order.back')"
          data-testid="order-back"
        />
        <div>
          <h1 class="page-title">
            {{
              t('order.formTitle', {
                blueprint: selected?.item.spec.displayName || props.blueprint,
              })
            }}
          </h1>
          <p
            v-if="selected?.item.spec.description"
            class="text-body-medium text-medium-emphasis mt-1"
          >
            {{ selected.item.spec.description }}
          </p>
        </div>
      </div>
      <ErrorAlert v-if="loadError" :error="loadError" />
      <v-progress-linear v-else-if="store.loading && !selected" indeterminate />
      <v-alert v-else-if="!selected || !bp || !form" type="warning" variant="tonal">{{
        t('order.notFound', { name: props.blueprint })
      }}</v-alert>
      <v-row v-else>
        <v-col cols="12" md="7">
          <v-card border :title="t('order.choices')">
            <v-card-text>
              <v-text-field
                v-model="draft.name"
                :label="t('order.name')"
                :error-messages="errorsOf('name')"
                autofocus
                data-testid="order-name"
              >
                <template #append-inner><FieldHelp :text="t('order.nameHint')" /></template>
              </v-text-field>

              <div
                v-for="p in form.pools"
                :key="p.name"
                class="mt-2"
                :data-testid="`order-pool-${p.name}`"
              >
                <div class="text-title-small mb-2">{{ t('order.pool', { pool: p.name }) }}</div>
                <v-row dense>
                  <v-col cols="12" sm="5">
                    <v-text-field
                      v-if="p.workerLimits"
                      v-model.number="draft.pools[p.name]!.replicas"
                      type="number"
                      :min="p.workerLimits.min"
                      :max="p.workerLimits.max"
                      :label="t('order.workers')"
                      :suffix="t('order.limits', p.workerLimits)"
                      :error-messages="errorsOf(`parameters.workerPools.${p.name}.replicas`)"
                      :data-testid="`order-workers-${p.name}`"
                    >
                      <template #append-inner>
                        <FieldHelp
                          :text="
                            t('order.workersHint', {
                              ...p.workerLimits,
                              def: p.replicas,
                              md: `${draft.name || '<name>'}-${p.name}`,
                            })
                          "
                        />
                      </template>
                    </v-text-field>
                    <v-text-field
                      v-else
                      :model-value="p.replicas"
                      :label="t('order.workers')"
                      :hint="t('order.fixed')"
                      persistent-hint
                      readonly
                      variant="plain"
                    />
                  </v-col>
                  <v-col cols="12" sm="7">
                    <v-select
                      v-if="p.sizeChoices"
                      v-model="draft.pools[p.name]!.machineSize"
                      :items="p.sizeChoices"
                      :label="t('order.size')"
                      :error-messages="errorsOf(`parameters.workerPools.${p.name}.machineSize`)"
                      :data-testid="`order-size-${p.name}`"
                    >
                      <template #append-inner>
                        <FieldHelp
                          :text="t('order.sizeHint', { def: p.machineSize, ...sizeTarget })"
                        />
                      </template>
                    </v-select>
                    <v-text-field
                      v-else
                      :model-value="p.machineSize"
                      :label="t('order.size')"
                      :hint="t('order.fixed')"
                      persistent-hint
                      readonly
                      variant="plain"
                    />
                  </v-col>
                </v-row>
              </div>

              <v-select
                v-if="form.versions"
                v-model="draft.version"
                :items="form.versions"
                :label="t('order.version')"
                :error-messages="errorsOf('parameters.kubernetesVersion')"
                class="mt-2"
                data-testid="order-version"
              >
                <template #append-inner>
                  <FieldHelp :text="t('order.versionHint', { def: form.version })" />
                </template>
              </v-select>

              <v-combobox
                v-model="draft.labels"
                :label="t('order.labels')"
                :error-messages="labelErrors"
                multiple
                chips
                closable-chips
                class="mt-2"
                data-testid="order-labels"
              >
                <template #append-inner><FieldHelp :text="t('order.labelsHint')" /></template>
              </v-combobox>
            </v-card-text>
          </v-card>
        </v-col>

        <v-col cols="12" md="5">
          <v-card border :title="t('order.fixedTitle')" data-testid="order-fixed">
            <v-card-text v-if="fixed">
              <v-table density="compact">
                <tbody>
                  <tr v-for="[label, value] in fixed.rows" :key="label">
                    <td class="text-medium-emphasis">{{ label }}</td>
                    <td>{{ value }}</td>
                  </tr>
                  <tr>
                    <td class="text-medium-emphasis">{{ t('order.addons') }}</td>
                    <td>{{ fixed.addons.join(', ') || '–' }}</td>
                  </tr>
                  <tr>
                    <td class="text-medium-emphasis">{{ t('order.blueprintLabels') }}</td>
                    <td>
                      <v-chip
                        v-for="l in fixed.labels"
                        :key="l"
                        size="small"
                        variant="tonal"
                        class="me-1 my-1"
                        >{{ l }}</v-chip
                      >
                      <span v-if="!fixed.labels.length">–</span>
                    </td>
                  </tr>
                </tbody>
              </v-table>
            </v-card-text>
          </v-card>
        </v-col>

        <v-col cols="12">
          <v-alert type="info" variant="tonal" class="mb-4" data-testid="order-notice">
            <div>{{ t('order.noPreview') }}</div>
            <div class="mt-1">{{ t('order.afterwards') }}</div>
          </v-alert>
          <v-alert
            v-for="m in otherErrors"
            :key="m"
            type="error"
            variant="tonal"
            density="compact"
            class="mb-2"
            >{{ m }}</v-alert
          >
          <ErrorAlert v-if="orderError" :error="orderError" class="mb-4" />
          <div class="d-flex ga-2">
            <v-spacer />
            <v-btn variant="text" :to="{ name: 'cluster-order' }">{{ t('common.cancel') }}</v-btn>
            <v-btn
              color="primary"
              variant="flat"
              prepend-icon="mdi-rocket-launch-outline"
              :loading="ordering"
              :disabled="submitted && !valid"
              data-testid="order-submit"
              @click="order"
              >{{ t('order.submit') }}</v-btn
            >
          </div>
        </v-col>
      </v-row>
    </template>
  </v-container>
</template>
