import { describe, expect, it } from 'vitest';
import { ClusterBlueprintSpecSchema, type ClusterBlueprintSpecInput } from './blueprint.js';
import { newOrderDraft, orderForm, orderIssues, orderRequest } from './blueprint-order.js';

const input: ClusterBlueprintSpecInput = {
  displayName: 'Small',
  connection: 'home',
  cluster: {
    name: 'example',
    namespace: 'team-a',
    labels: { addons: 'base' },
    kubernetes: { version: 'v1.35.9+rke2r1' },
    topology: {
      mode: 'standard',
      controlPlane: { replicas: 1, machineSize: 'a2-ram4-disk50-perf1' },
      workerPools: [
        { name: 'default', replicas: 2, machineSize: 'a2-ram4-disk50-perf1' },
        { name: 'gpu', replicas: 1, machineSize: 'a8-gpu' },
      ],
    },
    infrastructure: {
      provider: 'openstack',
      credentialRef: 'infomaniak',
      image: '6f1b2a3c-0d4e-4f5a-8b6c-7d8e9fa0b1c2',
      externalNetwork: '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
    },
  },
  parameters: {
    workerCounts: [{ pool: 'default', min: 1, max: 3 }],
    machineSizes: [{ pool: 'default', choices: ['a2-ram4-disk50-perf1', 'a4-ram8-disk50-perf1'] }],
    kubernetesVersions: ['v1.35.9+rke2r1', 'v1.36.6+rke2r2'],
  },
};
const bp = ClusterBlueprintSpecSchema.parse(input);

describe('order form of a blueprint (FP40-F-08)', () => {
  it('offers the parameters and keeps everything else fixed', () => {
    expect(orderForm(bp)).toEqual({
      pools: [
        {
          name: 'default',
          replicas: 2,
          machineSize: 'a2-ram4-disk50-perf1',
          workerLimits: { min: 1, max: 3 },
          sizeChoices: ['a2-ram4-disk50-perf1', 'a4-ram8-disk50-perf1'],
        },
        { name: 'gpu', replicas: 1, machineSize: 'a8-gpu' },
      ],
      versions: ['v1.35.9+rke2r1', 'v1.36.6+rke2r2'],
      version: 'v1.35.9+rke2r1',
    });
  });

  it('builds the API request with the offered parameters only', () => {
    const draft = newOrderDraft(bp);
    draft.name = ' shop ';
    draft.pools.default = { replicas: 3, machineSize: 'a4-ram8-disk50-perf1' };
    draft.pools.gpu = { replicas: 5, machineSize: 'other' };
    draft.version = 'v1.36.6+rke2r2';
    draft.labels = ['team=shop'];
    expect(orderRequest(bp, draft)).toEqual({
      name: 'shop',
      parameters: {
        workerPools: { default: { replicas: 3, machineSize: 'a4-ram8-disk50-perf1' } },
        kubernetesVersion: 'v1.36.6+rke2r2',
      },
      labels: { team: 'shop' },
    });
    expect(orderIssues('small', bp, draft)).toEqual({});
  });

  it('reports problems by field like the API (hard rule 2)', () => {
    const draft = newOrderDraft(bp);
    draft.name = 'Bad_Name';
    draft.pools.default!.replicas = 4;
    draft.labels = ['addons=none'];
    const issues = orderIssues('small', bp, draft);
    expect(Object.keys(issues).sort()).toEqual([
      'labels.addons',
      'name',
      'parameters.workerPools.default.replicas',
    ]);
    expect(issues['labels.addons']).toEqual(['The blueprint sets this label to "base"']);
  });

  it('refuses an empty number of workers instead of ordering none', () => {
    const draft = newOrderDraft(bp);
    draft.name = 'shop';
    (draft.pools.default as { replicas: unknown }).replicas = '';
    expect(Object.keys(orderIssues('small', bp, draft))).toEqual([
      'parameters.workerPools.default.replicas',
    ]);
  });

  it('leaves the parameters out when the blueprint offers none', () => {
    const fixed = ClusterBlueprintSpecSchema.parse({ ...input, parameters: {} });
    const draft = { ...newOrderDraft(fixed), name: 'shop' };
    expect(orderRequest(fixed, draft)).toEqual({ name: 'shop', parameters: {} });
    expect(orderForm(fixed).versions).toBeUndefined();
  });
});
