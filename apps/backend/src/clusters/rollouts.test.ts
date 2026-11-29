import { describe, expect, it } from 'vitest';
import { addressWarning, analyzeRollouts } from './rollouts.js';

const md = (status: Record<string, number>, replicas = 2) => ({
  kind: 'MachineDeployment',
  name: 'demo-default',
  before: { spec: { replicas, template: { spec: { version: 'v1' } } }, status },
  after: { spec: { replicas, template: { spec: { version: 'v1' } } } },
});
const machine = (name: string, set: string) => ({
  metadata: {
    name,
    labels: {
      'cluster.x-k8s.io/deployment-name': 'demo-default',
      'cluster.x-k8s.io/set-name': set,
    },
  },
});
const run = (objects: ReturnType<typeof md>[], machines: ReturnType<typeof machine>[]) =>
  analyzeRollouts({
    controlPlaneKinds: ['RKE2ControlPlane', 'K0sControlPlane'],
    objects,
    removedDeployments: [],
    machines,
    workerVersionPending: false,
  }).running;

describe('running rollouts (FP7-F-17)', () => {
  it('reports a MachineDeployment with machines of two MachineSets', () => {
    expect(
      run(
        [md({ replicas: 2, readyReplicas: 2, upToDateReplicas: 1 })],
        [machine('a', 'old'), machine('b', 'new')],
      ),
    ).toEqual(['MachineDeployment demo-default']);
  });

  it('reports a surge or machines that are not ready yet', () => {
    expect(run([md({ replicas: 3, readyReplicas: 2, upToDateReplicas: 1 })], [])).toHaveLength(1);
    expect(run([md({ replicas: 2, readyReplicas: 1, upToDateReplicas: 1 })], [])).toHaveLength(1);
  });

  it('reports a control plane while old machines still exist', () => {
    const cp = {
      kind: 'K0sControlPlane',
      name: 'demo-control-plane',
      before: { spec: { replicas: 1 }, status: { replicas: 2, upToDateReplicas: 1 } },
      after: { spec: { replicas: 1 } },
    };
    expect(run([cp as never], [])).toEqual(['K0sControlPlane demo-control-plane']);
  });

  it('does not block on ready machines that never count as up to date (FP9: kubelet version)', () => {
    expect(
      run(
        [md({ replicas: 2, readyReplicas: 2, upToDateReplicas: 0 })],
        [machine('a', 'only'), machine('b', 'only')],
      ),
    ).toEqual([]);
  });
});

describe('free node address for a rollout (Proxmox VE)', () => {
  it('warns when every address is used and machines are replaced', () => {
    expect(addressWarning(3, 3, true)).toMatch(/all 3 node addresses of the cluster are in use/);
    expect(addressWarning(4, 3, true)).toBeUndefined();
    // Nothing is replaced, or the infrastructure has no fixed list.
    expect(addressWarning(3, 3, false)).toBeUndefined();
    expect(addressWarning(undefined, 3, true)).toBeUndefined();
  });
});
