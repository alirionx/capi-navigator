import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createVuetify } from 'vuetify';
import * as components from 'vuetify/components';
import { ClusterSpecSchema, type ClusterStatus } from '@capi-navigator/shared';
import { createAppI18n } from '../../i18n/index.js';
import ClusterConfiguration from './ClusterConfiguration.vue';

const spec = ClusterSpecSchema.parse({
  name: 'pve',
  namespace: 'default',
  kubernetes: { version: 'v1.35.9+rke2r1' },
  topology: {
    mode: 'all-in-one',
    controlPlane: { replicas: 1, machineSize: 'medium' },
    workerPools: [],
  },
  infrastructure: {
    provider: 'proxmox',
    credentialRef: 'homelab',
    sourceNode: 'homeserver',
    image: '7112',
    storage: 'local-zfs',
    network: {
      nodeCidr: '10.20.0.0/24',
      gateway: '10.20.0.1',
      addresses: ['10.20.0.71-10.20.0.75'],
    },
    apiEndpoint: '10.20.0.89',
  },
});
const status = { machines: [], machineDeployments: [] } as unknown as ClusterStatus;
const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
const emptyPreview = { diffs: [], rollouts: [], drift: [], warnings: [], blockers: [] };

describe('ClusterConfiguration: infrastructure settings (FP-33)', () => {
  let requests: { url: string; body: unknown }[];
  beforeEach(() => {
    requests = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    // Vuetify's dialog positions itself against the visual viewport.
    vi.stubGlobal('visualViewport', Object.assign(new EventTarget(), { width: 1024, height: 768 }));
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => {
        requests.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
        if (url.endsWith('/spec')) return Promise.resolve(json(spec));
        if (url.endsWith('/changes/preview')) return Promise.resolve(json(emptyPreview));
        return Promise.resolve(json([]));
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('shows the changeable fields and sends only declared ones', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const w = mount(ClusterConfiguration, {
      props: { connection: 'home', namespace: 'default', name: 'pve', status },
      global: { plugins: [pinia, createAppI18n(), createVuetify({ components })] },
      attachTo: document.body,
    });
    await flushPromises();
    const card = w.get('[data-testid="day2-infra"]');
    expect(card.text()).toContain('ProxmoxCluster');
    expect(card.text()).toContain('Memory scheduling (%)');
    expect(card.text()).toContain('10.20.0.71-10.20.0.75');
    expect(card.text()).not.toContain('Gateway');

    await card.get('[data-testid="day2-infra-change"]').trigger('click');
    await flushPromises();
    const dialog = document.body;
    expect(dialog.textContent).toContain('addresses can only be added');
    const input = dialog.querySelector<HTMLInputElement>('[data-testid="pve-addresses"] input')!;
    input.value = '10.20.0.71-10.20.0.75, 10.20.0.76';
    input.dispatchEvent(new Event('input'));
    await flushPromises();
    dialog.querySelector<HTMLButtonElement>('[data-testid="change-preview"]')!.click();
    await flushPromises();
    const sent = requests.filter((r) => r.url.endsWith('/changes/preview')).at(-1)!.body;
    expect(sent).toEqual({
      change: {
        type: 'infrastructure',
        values: {
          memoryAdjustment: 0,
          'network.dnsNameservers': ['1.1.1.1', '8.8.8.8'],
          'network.addresses': ['10.20.0.71-10.20.0.75', '10.20.0.76'],
          'network.loadBalancerAddresses': null,
          allowedNodes: null,
        },
      },
    });
    w.unmount();
  });
});

describe('ClusterConfiguration: blueprint clusters (FP40-F-10)', () => {
  const pooled = ClusterSpecSchema.parse({
    ...spec,
    blueprint: 'small',
    topology: {
      mode: 'standard',
      controlPlane: { replicas: 1, machineSize: 'medium' },
      workerPools: [
        { name: 'default', replicas: 2, machineSize: 'medium' },
        { name: 'fixed', replicas: 1, machineSize: 'medium' },
      ],
    },
  });
  const blueprint = {
    name: 'small',
    spec: {
      displayName: 'Small',
      description: '',
      connection: 'home',
      cluster: { ...pooled, name: 'example', blueprint: undefined },
      addressPool: ['10.20.0.100-10.20.0.119'],
      parameters: {
        workerCounts: [{ pool: 'default', min: 1, max: 4 }],
        machineSizes: [{ pool: 'default', choices: ['medium', 'large'] }],
      },
    },
    parametersSchema: {},
  };
  let requests: { url: string; body: unknown }[];
  let blueprints: unknown[];
  beforeEach(() => {
    requests = [];
    blueprints = [blueprint];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    vi.stubGlobal('visualViewport', Object.assign(new EventTarget(), { width: 1024, height: 768 }));
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => {
        requests.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
        if (url.endsWith('/spec')) return Promise.resolve(json(pooled));
        if (url.endsWith('/changes/preview')) return Promise.resolve(json(emptyPreview));
        if (url === '/api/blueprints') return Promise.resolve(json(blueprints));
        return Promise.resolve(json([]));
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  const mountIt = async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const w = mount(ClusterConfiguration, {
      props: { connection: 'home', namespace: 'default', name: 'pve', status, blueprint: 'small' },
      global: { plugins: [pinia, createAppI18n(), createVuetify({ components })] },
      attachTo: document.body,
    });
    await flushPromises();
    return w;
  };

  it('offers workers and sizes of the offered pools within the limits', async () => {
    const w = await mountIt();
    expect(w.find('[data-testid="day2-group-default"]').exists()).toBe(false);
    const fixed = w.get('[data-testid="day2-blueprint-pool-fixed"]');
    expect(fixed.text()).toContain('fixed by the blueprint');
    expect(fixed.find('button').exists()).toBe(false);

    await w.get('[data-testid="day2-scale-default"]').trigger('click');
    await flushPromises();
    const input = document.body.querySelector<HTMLInputElement>(
      '[data-testid="day2-replicas"] input',
    )!;
    const previewButton = () =>
      document.body.querySelector<HTMLButtonElement>('[data-testid="change-preview"]')!;
    input.value = '5';
    input.dispatchEvent(new Event('input'));
    await flushPromises();
    expect(previewButton().disabled).toBe(true);
    input.value = '4';
    input.dispatchEvent(new Event('input'));
    await flushPromises();
    previewButton().click();
    await flushPromises();
    expect(requests.filter((r) => r.url.endsWith('/changes/preview')).at(-1)!.body).toEqual({
      change: { type: 'scale', pool: 'default', replicas: 4 },
    });
    w.unmount();
  });

  it('sends only the machine size, as the blueprint allows nothing else', async () => {
    const w = await mountIt();
    await w.get('[data-testid="day2-size-default"]').trigger('click');
    await flushPromises();
    const vm = w.vm as unknown as { form: { group: { machineSize: string } } };
    vm.form.group.machineSize = 'large';
    await flushPromises();
    document.body.querySelector<HTMLButtonElement>('[data-testid="change-preview"]')!.click();
    await flushPromises();
    expect(requests.filter((r) => r.url.endsWith('/changes/preview')).at(-1)!.body).toEqual({
      change: { type: 'machine', group: 'default', machineSize: 'large' },
    });
    w.unmount();
  });

  it('says so when the blueprint is gone', async () => {
    blueprints = [];
    const w = await mountIt();
    expect(w.get('[data-testid="day2-blueprint-gone"]').text()).toContain('limits are unknown');
    expect(w.find('[data-testid="day2-scale-default"]').exists()).toBe(false);
    w.unmount();
  });
});

describe('ClusterConfiguration: SSH keys (FP7-F-21)', () => {
  const KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExampleKeyOnly1 ops@example';
  const NEW = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExampleKeyOnly2 dev@example';
  let requests: { url: string; body: unknown }[];
  beforeEach(() => {
    requests = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    vi.stubGlobal('visualViewport', Object.assign(new EventTarget(), { width: 1024, height: 768 }));
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => {
        requests.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
        if (url.endsWith('/spec')) return Promise.resolve(json({ ...spec, sshPublicKeys: [KEY] }));
        if (url.endsWith('/changes/preview')) return Promise.resolve(json(emptyPreview));
        return Promise.resolve(json([]));
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('shows the keys shortened and sends the changed list after checking it', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const w = mount(ClusterConfiguration, {
      props: { connection: 'home', namespace: 'default', name: 'pve', status },
      global: { plugins: [pinia, createAppI18n(), createVuetify({ components })] },
      attachTo: document.body,
    });
    await flushPromises();
    const card = w.get('[data-testid="day2-ssh-keys"]');
    expect(card.text()).toContain('ssh-ed25519 …mpleKeyOnly1 ops@example');
    await card.get('[data-testid="day2-ssh-keys-change"]').trigger('click');
    await flushPromises();
    const area = document.body.querySelector<HTMLTextAreaElement>(
      '[data-testid="day2-ssh-keys-input"] textarea',
    )!;
    const previewButton = () =>
      document.body.querySelector<HTMLButtonElement>('[data-testid="change-preview"]')!;
    expect(previewButton().disabled).toBe(true); // unchanged
    area.value = `${KEY}\nnot a key`;
    area.dispatchEvent(new Event('input'));
    await flushPromises();
    expect(document.body.textContent).toContain('Line 2: An OpenSSH public key');
    expect(previewButton().disabled).toBe(true);
    area.value = `  ${NEW}  \n\n${KEY}`;
    area.dispatchEvent(new Event('input'));
    await flushPromises();
    previewButton().click();
    await flushPromises();
    expect(requests.filter((r) => r.url.endsWith('/changes/preview')).at(-1)!.body).toEqual({
      change: { type: 'sshKeys', keys: [NEW, KEY] },
    });
    w.unmount();
  });

  it('offers no change for blueprint clusters (FP34-F-07)', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const w = mount(ClusterConfiguration, {
      props: { connection: 'home', namespace: 'default', name: 'pve', status, blueprint: 'small' },
      global: { plugins: [pinia, createAppI18n(), createVuetify({ components })] },
      attachTo: document.body,
    });
    await flushPromises();
    expect(w.find('[data-testid="day2-ssh-keys"]').exists()).toBe(true);
    expect(w.find('[data-testid="day2-ssh-keys-change"]').exists()).toBe(false);
    w.unmount();
  });
});
