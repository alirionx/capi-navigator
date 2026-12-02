import { describe, expect, it } from 'vitest';
import {
  applySpecChange,
  objectsTouchedBy,
  scalePool,
  setBastion,
  setLabels,
  SpecChangeError,
  SpecChangeSchema,
} from './changes.js';
import { ClusterSpecSchema, type ClusterSpec } from './spec.js';
import { transform } from './transform.js';

const spec: ClusterSpec = ClusterSpecSchema.parse({
  name: 'demo',
  namespace: 'team-a',
  labels: { env: 'test' },
  kubernetes: { version: 'v1.35.9+rke2r1' },
  topology: {
    mode: 'standard',
    controlPlane: { replicas: 1, machineSize: 'a2-ram4-disk50-perf1' },
    workerPools: [
      { name: 'default', replicas: 2, machineSize: 'a4-ram8-disk50-perf1' },
      { name: 'gpu', replicas: 1, machineSize: 'a8-ram32-disk80-perf1' },
    ],
  },
  infrastructure: {
    provider: 'openstack',
    credentialRef: 'infomaniak',
    image: '6f1b2a3c-0d4e-4f5a-8b6c-7d8e9fa0b1c2',
    externalNetwork: '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
  },
});
const ctx = { credential: { cloudName: 'infomaniak' } };
const byKey = (s: ClusterSpec) =>
  new Map(transform(s, ctx).map((o) => [`${o.kind}/${o.metadata.name}`, JSON.stringify(o)]));

describe('spec changes (FP6-F-05, FP6-F-07)', () => {
  it('scales one pool and changes only its MachineDeployment and the stored spec (hard rule 5)', () => {
    const scaled = scalePool(spec, 'default', 3);
    expect(scaled.topology.workerPools.map((p) => p.replicas)).toEqual([3, 1]);
    const before = byKey(spec);
    const after = byKey(scaled);
    expect([...after.keys()]).toEqual([...before.keys()]); // same template names
    const changed = [...after.keys()].filter((k) => after.get(k) !== before.get(k));
    expect(changed).toEqual(['Cluster/demo', 'MachineDeployment/demo-default']);
  });

  it('rejects unknown pools and all-in-one clusters', () => {
    expect(() => scalePool(spec, 'nope', 1)).toThrow(SpecChangeError);
    const aio = ClusterSpecSchema.parse({
      ...spec,
      topology: { mode: 'all-in-one', controlPlane: spec.topology.controlPlane, workerPools: [] },
    });
    expect(() => scalePool(aio, 'default', 1)).toThrow(/all-in-one/);
  });

  it('replaces user labels, changes only the Cluster and protects reserved prefixes', () => {
    const labelled = setLabels(spec, { env: 'prod', team: 'a' });
    expect(labelled.labels).toEqual({ env: 'prod', team: 'a' });
    const before = byKey(spec);
    const after = byKey(labelled);
    expect([...after.keys()].filter((k) => after.get(k) !== before.get(k))).toEqual([
      'Cluster/demo',
    ]);
    expect(setLabels(spec, {}).labels).toBeUndefined();
    expect(() => setLabels(spec, { 'capi-navigator.io/ccm': 'x' })).toThrow(/reserved/);
    expect(() => setLabels(spec, { 'cluster.x-k8s.io/cluster-name': 'x' })).toThrow(/reserved/);
    // Only the prefixes themselves: subdomains stay free, e.g. for a service broker (CNR-03).
    expect(setLabels(spec, { 'osb.capi-navigator.io/instance-id': 'x' }).labels).toEqual({
      'osb.capi-navigator.io/instance-id': 'x',
    });
  });

  it('enables and disables the bastion without touching machine templates (FP5-F-20)', () => {
    const withKey = ClusterSpecSchema.parse({
      ...spec,
      infrastructure: { ...spec.infrastructure, sshKeyName: 'my-keys' },
    });
    const on = setBastion(withKey, { enabled: true, machineSize: 'a1-ram2-disk20-perf1' });
    const before = byKey(withKey);
    const after = byKey(on);
    expect([...after.keys()].filter((k) => after.get(k) !== before.get(k))).toEqual([
      'Cluster/demo',
      'OpenStackCluster/demo',
    ]);
    // Disabling keeps the size, which CAPO needs while it deletes the bastion.
    const off = setBastion(on, { enabled: false });
    expect('bastion' in off.infrastructure && off.infrastructure.bastion).toEqual({
      enabled: false,
      machineSize: 'a1-ram2-disk20-perf1',
    });
    expect(() => setBastion(on, { enabled: true, machineSize: 'a2-ram4-disk50-perf1' })).toThrow(
      /Disable the bastion first/,
    );
    expect(() => setBastion(spec, { enabled: true, machineSize: 'x' })).toThrow(/key pair/);
  });
});

describe('SSH keys as day-2 change (FP7-F-21)', () => {
  const KEY =
    'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIKrIHSBdeeZmhqlRZtwBtnOO/ExampleKeyOnly1 ops@example';
  const OTHER =
    'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExampleKeyOnly2Ab0Cd1Ef2Gh3Ij4Kl5Mn6Op dev@example';
  const now = new Date(0);
  const kinds = (keys: string[]) => [...keys].map((k) => k.split('/')[0]).sort();

  for (const [flavor, version] of [
    ['rke2', 'v1.35.9+rke2r1'],
    ['k0s', 'v1.35.9+k0s.0'],
    ['kubeadm', 'v1.35.11'],
  ] as const) {
    it(`replaces the bootstrap templates and changes the control plane with ${flavor} (hard rule 5)`, () => {
      const base = ClusterSpecSchema.parse({
        ...spec,
        kubernetes: { flavor, version },
        sshPublicKeys: [KEY],
      });
      const next = applySpecChange(base, { type: 'sshKeys', keys: [KEY, OTHER] }, now);
      expect(next.sshPublicKeys).toEqual([KEY, OTHER]);
      const before = byKey(base);
      const after = byKey(next);
      const added = [...after.keys()].filter((k) => !before.has(k));
      const removed = [...before.keys()].filter((k) => !after.has(k));
      const changed = [...after.keys()].filter(
        (k) => before.has(k) && after.get(k) !== before.get(k),
      );
      // New worker bootstrap templates with new names; the old ones are left as they are.
      expect(kinds(added)).toEqual(kinds(removed));
      expect(added.length).toBeGreaterThanOrEqual(2);
      expect(added.every((k) => k.endsWith('ConfigTemplate') || /ConfigTemplate\//.test(k))).toBe(
        true,
      );
      // Control plane and both MachineDeployments switch over; nothing about the infrastructure.
      expect(changed.some((k) => /ControlPlane\//.test(k))).toBe(true);
      expect(changed.filter((k) => k.startsWith('MachineDeployment/')).sort()).toEqual([
        'MachineDeployment/demo-default',
        'MachineDeployment/demo-gpu',
      ]);
      expect(changed.some((k) => k.startsWith('OpenStack'))).toBe(false);
      expect(JSON.stringify([...after.values()])).toContain('ExampleKeyOnly2');
    });
  }

  it('removes all keys, refuses unchanged keys and keys that are no OpenSSH keys', () => {
    const base = ClusterSpecSchema.parse({ ...spec, sshPublicKeys: [KEY] });
    expect(applySpecChange(base, { type: 'sshKeys', keys: [] }, now).sshPublicKeys).toEqual([]);
    expect(() => applySpecChange(base, { type: 'sshKeys', keys: [KEY] }, now)).toThrow(
      SpecChangeError,
    );
    for (const keys of [['not a key'], Array.from({ length: 21 }, () => KEY)]) {
      expect(SpecChangeSchema.safeParse({ type: 'sshKeys', keys }).success).toBe(false);
    }
  });
});

describe('objects touched by a change (ADR-0025)', () => {
  const kubeadmAio = ClusterSpecSchema.parse({
    ...spec,
    kubernetes: { flavor: 'kubeadm', version: 'v1.35.9' },
    topology: {
      mode: 'all-in-one',
      controlPlane: { replicas: 1, machineSize: 'a2-ram4-disk50-perf1' },
      workerPools: [],
    },
  });

  it('a label change touches only the Cluster, even if the live objects are older', () => {
    const touched = objectsTouchedBy(
      transform(kubeadmAio, ctx),
      transform(setLabels(kubeadmAio, { knecht: 'true' }), ctx),
    );
    expect([...touched]).toEqual(['Cluster/demo']);
  });

  it('a scale change touches the control plane, an unchanged spec nothing', () => {
    const scaled = ClusterSpecSchema.parse({
      ...kubeadmAio,
      topology: {
        ...kubeadmAio.topology,
        controlPlane: { ...kubeadmAio.topology.controlPlane, replicas: 3 },
      },
    });
    const touched = objectsTouchedBy(transform(kubeadmAio, ctx), transform(scaled, ctx));
    expect([...touched].some((k) => k.startsWith('KubeadmControlPlane/'))).toBe(true);
    expect(objectsTouchedBy(transform(kubeadmAio, ctx), transform(kubeadmAio, ctx)).size).toBe(0);
  });

  it('new objects count as touched', () => {
    expect([...objectsTouchedBy([], transform(kubeadmAio, ctx))].length).toBe(
      transform(kubeadmAio, ctx).length,
    );
  });
});
