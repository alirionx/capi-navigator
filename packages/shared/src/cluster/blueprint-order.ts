import {
  blueprintToSpecSchema,
  type BlueprintClusterRequest,
  type ClusterBlueprintSpec,
} from './blueprint.js';
import { labelsFromLines } from './wizard-draft.js';

/**
 * The order form of a blueprint (FP40-F-08, ADR-0048): what a person may choose and what the
 * blueprint fixes. Pure, so the form and its tests share one description; requests are checked
 * with the same schema as the API (`blueprintToSpecSchema`, hard rule 2).
 */

/** One worker pool of the order form. */
export interface OrderPool {
  name: string;
  /** Workers as in the base spec; the default of the form. */
  replicas: number;
  machineSize: string;
  /** Offered as parameter: the limits of the number of workers. */
  workerLimits?: { min: number; max: number };
  /** Offered as parameter: the machine sizes to choose from. */
  sizeChoices?: string[];
}

export interface OrderForm {
  pools: OrderPool[];
  /** Offered Kubernetes versions; unset: the base spec's version is fixed. */
  versions?: string[];
  /** Version of the base spec, the default. */
  version: string;
}

/** What the form holds; labels as `key=value` lines like in the wizard. */
export interface OrderDraft {
  name: string;
  pools: Record<string, { replicas: number; machineSize: string }>;
  version: string;
  labels: string[];
}

export function orderForm(bp: ClusterBlueprintSpec): OrderForm {
  const p = bp.parameters;
  return {
    pools: bp.cluster.topology.workerPools.map((pool) => {
      const limits = p.workerCounts.find((w) => w.pool === pool.name);
      const sizes = p.machineSizes.find((m) => m.pool === pool.name);
      return {
        name: pool.name,
        replicas: pool.replicas,
        machineSize: pool.machineSize,
        ...(limits ? { workerLimits: { min: limits.min, max: limits.max } } : {}),
        ...(sizes ? { sizeChoices: [...sizes.choices] } : {}),
      };
    }),
    ...(p.kubernetesVersions ? { versions: [...p.kubernetesVersions] } : {}),
    version: bp.cluster.kubernetes.version,
  };
}

/** A new order with the defaults of the blueprint. */
export function newOrderDraft(bp: ClusterBlueprintSpec): OrderDraft {
  const form = orderForm(bp);
  return {
    name: '',
    pools: Object.fromEntries(
      form.pools.map((p) => [p.name, { replicas: p.replicas, machineSize: p.machineSize }]),
    ),
    version: form.version,
    labels: [],
  };
}

/** A number input left empty is no number (the form's `v-model.number` gives ''). */
const count = (v: unknown): number => (v === '' || v == null ? Number.NaN : Number(v));

/** The API request of an order: only the parameters the blueprint offers. */
export function orderRequest(bp: ClusterBlueprintSpec, draft: OrderDraft): BlueprintClusterRequest {
  const form = orderForm(bp);
  const workerPools: Record<string, { replicas?: number; machineSize?: string }> = {};
  for (const pool of form.pools) {
    const value = draft.pools[pool.name];
    if (!value) continue;
    const fields = {
      ...(pool.workerLimits ? { replicas: count(value.replicas) } : {}),
      ...(pool.sizeChoices ? { machineSize: value.machineSize } : {}),
    };
    if (Object.keys(fields).length > 0) workerPools[pool.name] = fields;
  }
  const labels = labelsFromLines(draft.labels);
  return {
    name: draft.name.trim(),
    parameters: {
      ...(Object.keys(workerPools).length > 0 ? { workerPools } : {}),
      ...(form.versions ? { kubernetesVersion: draft.version } : {}),
    },
    ...(labels ? { labels } : {}),
  };
}

/**
 * Problems of an order by field path (`name`, `parameters.workerPools.<pool>.replicas`,
 * `labels.<key>`, `addressPool`, …), in the format of the API's `fieldErrors`. The address pool is
 * checked without the addresses in use, which only the backend knows.
 */
export function orderIssues(
  blueprintName: string,
  bp: ClusterBlueprintSpec,
  draft: OrderDraft,
): Record<string, string[]> {
  const result = blueprintToSpecSchema(blueprintName, bp).safeParse(orderRequest(bp, draft));
  if (result.success) return {};
  const out: Record<string, string[]> = {};
  for (const issue of result.error.issues) {
    const key = issue.path.map(String).join('.') || '_';
    (out[key] ??= []).push(issue.message);
  }
  return out;
}
