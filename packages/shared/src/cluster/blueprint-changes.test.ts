import { describe, expect, it } from 'vitest';
import { ClusterBlueprintSpecSchema, type ClusterBlueprintSpecInput } from './blueprint.js';
import { blueprintChangeVerdict, blueprintPoolLimits, growFromPool } from './blueprint-changes.js';
import { applySpecChange } from './changes.js';
import { ClusterSpecSchema, type ProxmoxInfra } from './spec.js';

const input: ClusterBlueprintSpecInput = {
  displayName: 'Small',
  connection: 'home',
  cluster: {
    name: 'example',
    namespace: 'osb',
    kubernetes: { version: 'v1.35.9+rke2r1' },
    topology: {
      mode: 'standard',
      controlPlane: { replicas: 1, machineSize: 'medium' },
      workerPools: [
        { name: 'default', replicas: 2, machineSize: 'medium' },
        { name: 'fixed', replicas: 1, machineSize: 'medium' },
      ],
    },
    infrastructure: {
      provider: 'proxmox',
      credentialRef: 'homelab',
      sourceNode: 'homeserver',
      image: '7112',
      storage: 'local-zfs',
      bootDisk: 'virtio0',
      network: {
        nodeCidr: '10.20.0.0/24',
        gateway: '10.20.0.1',
        addresses: ['10.20.0.71-10.20.0.88'],
      },
      apiEndpoint: '10.20.0.89',
    },
  },
  addressPool: ['10.20.0.100-10.20.0.119'],
  parameters: {
    workerCounts: [{ pool: 'default', min: 1, max: 5 }],
    machineSizes: [{ pool: 'default', choices: ['medium', 'large'] }],
  },
};
const bp = ClusterBlueprintSpecSchema.parse(input);
const verdict = (change: Parameters<typeof blueprintChangeVerdict>[3], b = bp) =>
  blueprintChangeVerdict('shop', 'small', b, change);

describe('changes of blueprint clusters by admins (FP40-F-10)', () => {
  it('allows workers and sizes of offered pools within the limits', () => {
    expect(verdict({ type: 'scale', pool: 'default', replicas: 5 })).toEqual({ allowed: true });
    expect(verdict({ type: 'machine', group: 'default', machineSize: 'large' })).toEqual({
      allowed: true,
    });
    expect(blueprintPoolLimits(bp, 'default')).toEqual({
      workers: { min: 1, max: 5 },
      sizes: ['medium', 'large'],
    });
    expect(blueprintPoolLimits(bp, 'fixed')).toBeUndefined();
  });

  it('answers 400 with the limits for values outside them', () => {
    expect(verdict({ type: 'scale', pool: 'default', replicas: 6 })).toMatchObject({
      allowed: false,
      status: 400,
      message: 'Pool default takes 1 to 5 workers (blueprint small)',
    });
    expect(verdict({ type: 'machine', group: 'default', machineSize: 'huge' })).toMatchObject({
      status: 400,
      message: 'Pool default takes the machine sizes medium, large (blueprint small)',
    });
  });

  it('refuses everything else with 409 (FP34-F-07)', () => {
    for (const change of [
      { type: 'scale', pool: 'fixed', replicas: 2 },
      { type: 'machine', group: 'fixed', machineSize: 'large' },
      { type: 'machine', group: 'control-plane', machineSize: 'large' },
      { type: 'machine', group: 'default', machineSize: 'large', image: '7113' },
      { type: 'machine', group: 'default', rootVolumeSizeGB: 80 },
      { type: 'scaleControlPlane', replicas: 3 },
      { type: 'labels', labels: { team: 'x' } },
      { type: 'removePool', pool: 'fixed' },
      { type: 'sshKeys', keys: [] as string[] },
    ] as const) {
      expect(verdict(change), JSON.stringify(change)).toMatchObject({
        allowed: false,
        status: 409,
      });
    }
  });

  it('refuses changes when the blueprint is gone, since its limits are unknown', () => {
    expect(
      blueprintChangeVerdict('shop', 'small', undefined, {
        type: 'scale',
        pool: 'default',
        replicas: 2,
      }),
    ).toMatchObject({ status: 409, message: expect.stringMatching(/no longer exists/) });
  });
});

describe('address pools grow with the cluster (FP40-F-10, FP34-F-14)', () => {
  // As ordered: API .100, nodes .101-.104 (1 + 2 + 1 for rollouts; the fixed pool not yet).
  const ordered = ClusterSpecSchema.parse({
    ...input.cluster,
    name: 'shop',
    topology: {
      ...input.cluster.topology,
      workerPools: [{ name: 'default', replicas: 2, machineSize: 'medium' }],
    },
    infrastructure: {
      ...input.cluster.infrastructure,
      apiEndpoint: '10.20.0.100',
      network: {
        ...(input.cluster.infrastructure as ProxmoxInfra).network,
        addresses: ['10.20.0.101-10.20.0.104'],
      },
    },
  });
  const scaled = (replicas: number) =>
    applySpecChange(ordered, { type: 'scale', pool: 'default', replicas }, new Date(0));
  const addresses = (s: ReturnType<typeof growFromPool>) =>
    typeof s === 'string' ? s : (s.infrastructure as ProxmoxInfra).network.addresses;

  it('keeps the addresses when they suffice, also when scaling down', () => {
    expect(growFromPool(bp, scaled(2), [])).toEqual(scaled(2));
    expect(addresses(growFromPool(bp, scaled(1), []))).toEqual(['10.20.0.101-10.20.0.104']);
  });

  it('adds free addresses of the pool, its own and used ones excluded', () => {
    // Another cluster uses .105-.106.
    expect(addresses(growFromPool(bp, scaled(4), ['10.20.0.105-10.20.0.106']))).toEqual([
      '10.20.0.101-10.20.0.104',
      '10.20.0.107-10.20.0.108',
    ]);
  });

  it('says how many are missing when the pool is used up', () => {
    expect(growFromPool(bp, scaled(5), ['10.20.0.105-10.20.0.118'])).toBe(
      'The address pool has 1 free address(es); the cluster needs 3 more for 7 node addresses (including 1 for rollouts).',
    );
  });

  it('changes nothing without a pool', () => {
    const noPool = { ...bp, addressPool: undefined };
    expect(growFromPool(noPool, scaled(5), [])).toEqual(scaled(5));
  });
});
