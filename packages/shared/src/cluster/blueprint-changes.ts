import type { ClusterBlueprintSpec } from './blueprint.js';
import type { SpecChange } from './changes.js';
import type { ClusterSpec } from './spec.js';
import { INFRA_PLUGINS } from './transform.js';

/**
 * FP40-F-10, ADR-0048: changes of a blueprint cluster by an admin (`blueprints.manage`). Only the
 * worker count and the machine size of the pools the blueprint offers as parameters, within the
 * blueprint's limits as it is now; everything else stays refused (FP34-F-07). Pure, so the backend
 * decides with it and the detail view offers the same.
 */

export type BlueprintChangeVerdict =
  | { allowed: true }
  /** 400: a value outside the limits; 409: a change the blueprint does not allow at all. */
  | { allowed: false; status: 400 | 409; message: string; hint?: string };

const BOUND_HINT =
  'Admins can change the number of workers and the machine size of the pools the blueprint offers, within its limits, and upgrade or reapply the cluster. For other changes create a new cluster from the blueprint.';

/** What an admin may change in a pool of a blueprint cluster; undefined: nothing. */
export function blueprintPoolLimits(
  bp: ClusterBlueprintSpec,
  pool: string,
): { workers?: { min: number; max: number }; sizes?: string[] } | undefined {
  const workers = bp.parameters.workerCounts.find((w) => w.pool === pool);
  const sizes = bp.parameters.machineSizes.find((m) => m.pool === pool);
  if (!workers && !sizes) return undefined;
  return {
    ...(workers ? { workers: { min: workers.min, max: workers.max } } : {}),
    ...(sizes ? { sizes: [...sizes.choices] } : {}),
  };
}

export function blueprintChangeVerdict(
  cluster: string,
  blueprint: string,
  /** The blueprint as it is now; undefined if it was deleted or no longer fits the schema. */
  bp: ClusterBlueprintSpec | undefined,
  change: SpecChange,
): BlueprintChangeVerdict {
  const refuse = (message: string, hint = BOUND_HINT): BlueprintChangeVerdict => ({
    allowed: false,
    status: 409,
    message,
    hint,
  });
  if (change.type !== 'scale' && change.type !== 'machine') {
    return refuse(
      `Cluster ${cluster} was created from blueprint ${blueprint} and stays bound to it`,
    );
  }
  if (!bp) {
    return refuse(
      `Blueprint ${blueprint} of cluster ${cluster} no longer exists or is no longer valid, so its limits are unknown`,
      'Restore or fix the blueprint on the Blueprints page; upgrade and reapply still work.',
    );
  }
  const pool = change.type === 'scale' ? change.pool : change.group;
  const limits = bp.cluster.topology.workerPools.some((p) => p.name === pool)
    ? blueprintPoolLimits(bp, pool)
    : undefined;
  if (change.type === 'scale') {
    if (!limits?.workers) {
      return refuse(`Blueprint ${blueprint} fixes the number of workers of pool ${pool}`);
    }
    const { min, max } = limits.workers;
    if (change.replicas < min || change.replicas > max) {
      return {
        allowed: false,
        status: 400,
        message: `Pool ${pool} takes ${min} to ${max} workers (blueprint ${blueprint})`,
        hint: 'The limits come from the blueprint; an admin can widen them there.',
      };
    }
    return { allowed: true };
  }
  const others = (['image', 'rootVolumeSizeGB', 'rootVolumeType'] as const).filter(
    (k) => change[k] !== undefined,
  );
  if (others.length > 0 || change.machineSize === undefined) {
    return refuse(`Blueprint ${blueprint} allows changing only the machine size`);
  }
  if (!limits?.sizes) {
    return refuse(`Blueprint ${blueprint} fixes the machine size of ${pool}`);
  }
  if (!limits.sizes.includes(change.machineSize)) {
    return {
      allowed: false,
      status: 400,
      message: `Pool ${pool} takes the machine sizes ${limits.sizes.join(', ')} (blueprint ${blueprint})`,
      hint: 'The choices come from the blueprint; an admin can add sizes there.',
    };
  }
  return { allowed: true };
}

/**
 * FP40-F-10: the changed spec with further addresses from the blueprint's pool if its nodes now
 * need more (Proxmox VE); unchanged without a pool. A string says why the pool does not suffice.
 */
export function growFromPool(
  bp: ClusterBlueprintSpec,
  next: ClusterSpec,
  used: string[],
): ClusterSpec | string {
  const grow = INFRA_PLUGINS[next.infrastructure.provider].addressPool?.grow;
  if (!grow || !bp.addressPool) return next;
  const infra = grow(next, next.infrastructure as never, bp.addressPool, used);
  if (typeof infra === 'string') return infra;
  return infra === next.infrastructure ? next : { ...next, infrastructure: infra };
}
