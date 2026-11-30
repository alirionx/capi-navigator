import { describe, expect, it } from 'vitest';
import type { ClusterSpecInput } from './spec.js';
import { draftFromSpec, newWizardDraft, specFromDraft, wizardGaps } from './wizard-draft.js';

const base = (): ClusterSpecInput => ({
  name: 'demo',
  namespace: 'team-a',
  labels: { env: 'test' },
  kubernetes: { version: 'v1.35.9+rke2r1' },
  topology: {
    mode: 'standard',
    controlPlane: { replicas: 3, machineSize: 'a2-ram4-disk0', rootVolumeSizeGB: 50 },
    workerPools: [
      {
        name: 'default',
        replicas: 2,
        machineSize: 'a4-ram8-disk50-perf1',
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
});

describe('wizard draft (FP40-F-03)', () => {
  it('fills the wizard from a spec', () => {
    const draft = draftFromSpec(base());
    expect(draft).toMatchObject({
      name: 'demo',
      namespace: 'team-a',
      labels: ['env=test'],
      provider: 'openstack',
      credential: 'infomaniak',
      cp: { replicas: 3, machineSize: 'a2-ram4-disk0', rootVolumeSizeGB: 50 },
      pools: [{ name: 'default', replicas: 2, nodeLabels: ['example.com/gpu=true'] }],
    });
    expect(draft.infra.openstack.sshKeyName).toBe('my-keys');
  });

  it('keeps the default pool for all-in-one clusters, so a mode change has one', () => {
    const spec = base();
    spec.topology = {
      mode: 'all-in-one',
      controlPlane: spec.topology.controlPlane,
      workerPools: [],
    };
    expect(draftFromSpec(spec).pools).toEqual(newWizardDraft().pools);
    expect(specFromDraft(draftFromSpec(spec)).topology.workerPools).toEqual([]);
  });

  it('ignores what only a running cluster carries', () => {
    const spec = base();
    spec.blueprint = 'small';
    spec.rollout = { maxSurge: 1, maxUnavailable: 0, rebuildRequestedAt: '2026-11-30T10:00:00Z' };
    spec.topology.workerPools![0]!.rebuildRequestedAt = '2026-11-30T10:00:00Z';
    (spec.infrastructure as Record<string, unknown>).bastion = { enabled: false };
    expect(wizardGaps(spec)).toEqual([]);
  });

  it('names what the wizard cannot show', () => {
    const spec = base();
    spec.topology.workerPools![0]!.rollout = { maxSurge: 2, maxUnavailable: 1 };
    spec.kubernetes.workerVersion = 'v1.34.12+rke2r1';
    expect(wizardGaps(spec)).toEqual([
      'kubernetes.workerVersion',
      'topology.workerPools.0.rollout',
    ]);
  });
});
