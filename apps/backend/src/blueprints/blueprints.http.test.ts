import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { ClusterSpec, ClusterSummary } from '@capi-navigator/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { SESSION_COOKIE } from '../auth/session.service.js';
import { ClustersService } from '../clusters/clusters.service.js';
import { APP_CONFIG, loadConfig } from '../config/config.js';
import { ConfigModule } from '../config/config.module.js';
import { configureApp } from '../configure-app.js';
import { KubeClientFactory } from '../kube/kube-client.factory.js';
import { KubeModule } from '../kube/kube.module.js';
import { StoreModule } from '../store/store.module.js';
import { StoreService } from '../store/store.service.js';
import { createFakeStore } from '../testing/fake-store.js';
import { BlueprintsController } from './blueprints.controller.js';
import { BlueprintsService } from './blueprints.service.js';

const ADMIN_PW = 'Initial-Admin-Pw-1';
const CSRF = { 'x-capi-navigator': '1' };

const cluster = {
  name: 'example',
  namespace: 'osb',
  labels: { addons: 'base' },
  kubernetes: { version: 'v1.35.9+rke2r1' },
  topology: {
    mode: 'standard',
    controlPlane: { replicas: 1, machineSize: 'medium' },
    workerPools: [{ name: 'default', replicas: 2, machineSize: 'medium' }],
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
};

const blueprint = (over: object = {}) => ({
  name: 'small',
  spec: {
    displayName: 'Small cluster',
    connection: 'home',
    cluster,
    addressPool: ['10.20.0.100-10.20.0.109'],
    parameters: {
      workerCounts: [{ pool: 'default', min: 1, max: 3 }],
      machineSizes: [{ pool: 'default', choices: ['medium', 'large'] }],
    },
    ...over,
  },
});

describe('cluster blueprints over HTTP (FP-34)', () => {
  let app: NestExpressApplication;
  let fake: ReturnType<typeof createFakeStore>;
  let admin: string;
  let operator: string;
  let otherOperator: string;
  let blockers: string[] = [];
  let existing: ClusterSummary[] = [];
  let used: string[] = [];
  const created: { connection: string; spec: ClusterSpec }[] = [];
  const clusters = {
    preview: vi.fn(async () => ({ yaml: 'kind: Cluster', objects: [], warnings: [], blockers })),
    create: vi.fn(async (connection: string, spec: ClusterSpec) => {
      created.push({ connection, spec });
      return {
        name: spec.name,
        namespace: spec.namespace,
        blueprint: spec.blueprint,
      } as ClusterSummary;
    }),
    list: vi.fn(async () => existing),
    usedAddresses: vi.fn(async () => used),
    // One after another like ClustersService.serialize; this test sends no parallel orders.
    serialize: <T>(_connection: string, fn: () => Promise<T>) => fn(),
  };
  const http = () => request(app.getHttpServer());
  const cookieFrom = (res: request.Response) =>
    ([] as string[])
      .concat(res.headers['set-cookie'] ?? [])
      .find((c) => c.startsWith(`${SESSION_COOKIE}=`))!
      .split(';')[0]!;
  const send = (method: 'post' | 'put' | 'delete', path: string, cookie: string, body?: object) =>
    http()[method](path).set(CSRF).set('Cookie', cookie).send(body);

  async function activate(username: string, initial: string): Promise<string> {
    const first = await http()
      .post('/api/auth/login')
      .set(CSRF)
      .send({ username, password: initial })
      .expect(200);
    const res = await http()
      .post('/api/auth/change-password')
      .set(CSRF)
      .set('Cookie', cookieFrom(first))
      .send({ currentPassword: initial, newPassword: `${initial}-new` })
      .expect(200);
    return cookieFrom(res);
  }
  async function createUser(username: string, bindings: object[]): Promise<string> {
    await send('post', '/api/users', admin, {
      username,
      bindings,
      password: 'Temp-Password-1',
    }).expect(201);
    return activate(username, 'Temp-Password-1');
  }

  beforeAll(async () => {
    fake = createFakeStore();
    const config = loadConfig({ INITIAL_ADMIN_PASSWORD: ADMIN_PW, LOG_JSON: 'false' });
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule, KubeModule, StoreModule, AuditModule, AuthModule],
      controllers: [BlueprintsController],
      providers: [BlueprintsService, { provide: ClustersService, useValue: clusters }],
    })
      .overrideProvider(APP_CONFIG)
      .useValue(config)
      .overrideProvider(StoreService)
      .useValue(fake.store)
      .overrideProvider(KubeClientFactory)
      .useValue({ homeCluster: () => ({ makeApiClient: () => ({}) }) })
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app, config);
    await app.init();
    admin = await activate('admin', ADMIN_PW);
    operator = await createUser('osb-op', [
      { role: 'operator', connections: ['home'], namespaces: ['osb'] },
    ]);
    otherOperator = await createUser('team-op', [
      { role: 'operator', connections: ['home'], namespaces: ['team-a'] },
    ]);
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    blockers = [];
    existing = [];
    used = [];
    created.length = 0;
  });

  it('saves a blueprint after the check and lists it with its parameter schema (FP34-F-03, F-04)', async () => {
    await send('post', '/api/blueprints', operator, blueprint()).expect(403);
    await send('post', '/api/blueprints', admin, blueprint()).expect(201);
    expect(clusters.preview).toHaveBeenLastCalledWith(
      'home',
      expect.objectContaining({ name: 'example' }),
      false,
    );
    const list = await http().get('/api/blueprints').set('Cookie', operator).expect(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].parametersSchema.properties.workerPools.properties.default).toMatchObject({
      properties: { replicas: { minimum: 1, maximum: 3, default: 2 } },
    });
    await send('post', '/api/blueprints', admin, blueprint()).expect(409);
  });

  it('refuses saving while the check fails (FP34-F-04)', async () => {
    blockers = ['Credential "homelab" may not be used in namespace osb.'];
    const res = await send('post', '/api/blueprints', admin, { ...blueprint(), name: 'blocked' });
    expect(res.status).toBe(409);
    expect(res.body.message).toContain('may not be used');
    blockers = [];
    await send('post', '/api/blueprints', admin, {
      name: 'old',
      spec: {
        ...blueprint().spec,
        parameters: { kubernetesVersions: ['v1.35.9+rke2r1', 'v1.30.0+rke2r1'] },
      },
    }).expect(400);
    await send('post', '/api/blueprints', admin, {
      name: 'bad',
      spec: {
        ...blueprint().spec,
        parameters: { workerCounts: [{ pool: 'gpu', min: 1, max: 2 }] },
      },
    }).expect(400);
  });

  it('creates a cluster in the blueprint namespace without a preview (FP34-F-05)', async () => {
    const res = await send('post', '/api/blueprints/small/clusters', operator, {
      name: 'ordered',
      parameters: { workerPools: { default: { replicas: 3, machineSize: 'large' } } },
      labels: { 'osb.example.com/instance-id': 'abc' },
    }).expect(201);
    expect(res.body).toMatchObject({ name: 'ordered', blueprint: 'small' });
    expect(created).toHaveLength(1);
    expect(created[0]!.connection).toBe('home');
    expect(created[0]!.spec).toMatchObject({
      name: 'ordered',
      namespace: 'osb',
      blueprint: 'small',
      labels: { addons: 'base', 'osb.example.com/instance-id': 'abc' },
      topology: { workerPools: [{ name: 'default', replicas: 3, machineSize: 'large' }] },
      // FP34-F-14: free addresses of the pool: API, 1 + 3 nodes and 1 for rollouts.
      infrastructure: {
        apiEndpoint: '10.20.0.100',
        network: { addresses: ['10.20.0.101-10.20.0.105'] },
      },
    });
    const audit = fake.auditEvents.find((e) => e.spec.action === 'cluster.create-from-blueprint');
    expect(audit?.spec).toMatchObject({
      actor: 'osb-op',
      outcome: 'success',
      target: { kind: 'Cluster', name: 'ordered' },
      request: { path: '/api/blueprints/small/clusters' },
    });
  });

  it('refuses an order when the address pool is used up (FP34-F-14)', async () => {
    used = ['10.20.0.100-10.20.0.106'];
    const res = await send('post', '/api/blueprints/small/clusters', operator, {
      name: 'ordered-2',
    }).expect(409);
    expect(res.body.message).toMatch(/address pool has 3 free/);
    expect(created).toHaveLength(0);
  });

  it('gives OpenStack clusters a free node network of the pool, 409 when used up (FP34-F-15)', async () => {
    const openstack = {
      ...cluster,
      infrastructure: {
        provider: 'openstack',
        credentialRef: 'infomaniak',
        image: '6f1b2a3c-0d4e-4f5a-8b6c-7d8e9fa0b1c2',
        externalNetwork: '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
        network: { nodeCidr: '10.7.0.0/24' },
      },
    };
    await send('post', '/api/blueprints', admin, {
      name: 'net',
      spec: {
        ...blueprint().spec,
        cluster: openstack,
        addressPool: ['10.7.0.0/23'],
        parameters: {},
      },
    }).expect(201);
    used = ['10.7.0.0/24'];
    await send('post', '/api/blueprints/net/clusters', operator, { name: 'os-1' }).expect(201);
    expect(clusters.usedAddresses).toHaveBeenLastCalledWith('home', 'openstack', 'infomaniak');
    expect(created[0]!.spec.infrastructure).toMatchObject({
      network: { nodeCidr: '10.7.1.0/24' },
    });
    used = ['10.7.0.0/24', '10.7.1.0/24'];
    const res = await send('post', '/api/blueprints/net/clusters', operator, {
      name: 'os-2',
    }).expect(409);
    expect(res.body.message).toMatch(/node network pool 10\.7\.0\.0\/23 has no free \/24/);
    expect(res.body.hint).toContain('CAPO has removed the subnet');
    expect(created).toHaveLength(1);
    await send('delete', '/api/blueprints/net', admin).expect(204);
  });

  it('checks the permission in the blueprint namespace and the parameters (FP34-F-05)', async () => {
    await send('post', '/api/blueprints/small/clusters', otherOperator, { name: 'x' }).expect(403);
    await send('post', '/api/blueprints/missing/clusters', operator, { name: 'x' }).expect(404);
    for (const body of [
      { name: 'x', parameters: { workerPools: { default: { replicas: 4 } } } },
      { name: 'x', parameters: { controlPlane: { replicas: 3 } } },
      { name: 'x', labels: { addons: 'none' } },
      { name: 'X_bad' },
    ]) {
      await send('post', '/api/blueprints/small/clusters', operator, body).expect(400);
    }
    expect(created).toHaveLength(0);
    // FP40-F-08: by field, for the order form.
    const res = await send('post', '/api/blueprints/small/clusters', operator, {
      name: 'x',
      parameters: { workerPools: { default: { replicas: 4 } } },
    }).expect(400);
    expect(res.body.fieldErrors).toEqual({
      'parameters.workerPools.default.replicas': [expect.stringMatching(/<=3/)],
    });
  });

  it('lets a role with only clusters.order order in its namespace (FP40-F-06)', async () => {
    await send('post', '/api/roles', admin, {
      name: 'orderer',
      displayName: 'Orders from blueprints',
      permissions: ['clusters.order'],
    }).expect(201);
    const orderer = await createUser('osb-orderer', [
      { role: 'orderer', connections: ['home'], namespaces: ['osb'] },
    ]);
    const elsewhere = await createUser('team-orderer', [
      { role: 'orderer', connections: ['home'], namespaces: ['team-a'] },
    ]);
    await send('post', '/api/blueprints/small/clusters', orderer, { name: 'ordered' }).expect(201);
    expect(created.map((c) => c.spec.namespace)).toEqual(['osb']);
    const res = await send('post', '/api/blueprints/small/clusters', elsewhere, {
      name: 'other',
    }).expect(403);
    expect(res.body.message).toBe(
      'This action requires the permission clusters.order or clusters.create in namespace osb',
    );
    // Managing blueprints stays with blueprints.manage.
    await send('post', '/api/blueprints/preview', orderer, blueprint()).expect(403);
    expect(created).toHaveLength(1);

    // Existing roles with clusters.create (e.g. a broker's token) keep ordering.
    await send('post', '/api/roles', admin, {
      name: 'creator',
      displayName: 'Creates clusters',
      permissions: ['clusters.create'],
    }).expect(201);
    const creator = await createUser('osb-creator', [
      { role: 'creator', connections: ['home'], namespaces: ['osb'] },
    ]);
    await send('post', '/api/blueprints/small/clusters', creator, { name: 'by-create' }).expect(
      201,
    );
    expect(created).toHaveLength(2);
  });

  it('replaces the blueprint as a whole (FP34-F-08)', async () => {
    const res = await send('put', '/api/blueprints/small', admin, {
      spec: { ...blueprint().spec, displayName: 'Small', parameters: {} },
    }).expect(200);
    expect(res.body.spec.parameters).toEqual({ workerCounts: [], machineSizes: [] });
    expect(fake.blueprints.get('small')!.spec.parameters).toEqual({
      workerCounts: [],
      machineSizes: [],
    });
    expect(res.body.parametersSchema.properties).toEqual({});
  });

  it('refuses deleting a blueprint that clusters use (FP34-F-09)', async () => {
    existing = [
      { name: 'ordered', namespace: 'osb', blueprint: 'small' } as ClusterSummary,
      { name: 'other', namespace: 'osb' } as ClusterSummary,
    ];
    const res = await send('delete', '/api/blueprints/small', admin).expect(409);
    expect(res.body.hint).toContain('osb/ordered');
    expect(res.body.hint).not.toContain('osb/other');
    const used = await http()
      .get('/api/blueprints/small/clusters')
      .set('Cookie', operator)
      .expect(200);
    expect(used.body.map((c: ClusterSummary) => c.name)).toEqual(['ordered']);
    existing = [];
    await send('delete', '/api/blueprints/small', operator).expect(403);
    await send('delete', '/api/blueprints/small', admin).expect(204);
    await http().get('/api/blueprints/small').set('Cookie', admin).expect(404);
  });
});
