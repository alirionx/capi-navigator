import { expect, test, type Page, type Route } from '@playwright/test';

// Blueprints from the cluster wizard (FP-40 part 1, acceptance criterion "Playwright"). Blueprints,
// credentials and cloud lookups are answered by fixtures, so the test changes nothing and needs
// no cloud; it needs an admin account and one management cluster connection:
//   E2E_ADMIN_PASSWORD=... pnpm test:e2e e2e/blueprints-wizard.spec.ts
const adminUser = process.env.E2E_ADMIN_USER ?? 'admin';
const adminPassword = process.env.E2E_ADMIN_PASSWORD;

const IMAGE = '6f1b2a3c-0d4e-4f5a-8b6c-7d8e9fa0b1c2';
const EXTERNAL = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const CREDENTIAL = 'e2e-openstack';

const base = {
  name: 'example',
  namespace: 'team-a',
  labels: { addons: 'base' },
  kubernetes: { flavor: 'rke2', version: 'v1.36.6+rke2r2' },
  topology: {
    mode: 'standard',
    controlPlane: { replicas: 1, machineSize: 'a2-ram4-disk20' },
    workerPools: [{ name: 'default', replicas: 2, machineSize: 'a4-ram8-disk50' }],
  },
  infrastructure: {
    provider: 'openstack',
    credentialRef: CREDENTIAL,
    image: IMAGE,
    externalNetwork: EXTERNAL,
    network: { nodeCidr: '10.6.0.0/24' },
    sshKeyName: 'ops',
  },
};
const parameters = {
  workerCounts: [{ pool: 'default', min: 1, max: 3 }],
  machineSizes: [{ pool: 'default', choices: ['a4-ram8-disk50', 'a8-ram16-disk80'] }],
};

const options: Record<string, { value: string; label: string }[]> = {
  images: [{ value: IMAGE, label: 'Ubuntu 24.04 LTS' }],
  externalNetworks: [{ value: EXTERNAL, label: 'ext-floating1' }],
  flavors: ['a2-ram4-disk20', 'a4-ram8-disk50', 'a8-ram16-disk80'].map((f) => ({
    value: f,
    label: f,
  })),
  keyPairs: [{ value: 'ops', label: 'ops' }],
};

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

/** Signs in and answers blueprints, credentials and lookups from fixtures; returns the saves. */
async function setUp(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(adminUser);
  await page.getByLabel('Password', { exact: true }).fill(adminPassword!);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/\/login/);
  const connections = (await (await page.request.get('/api/connections')).json()) as {
    name: string;
  }[];
  const connection = connections[0]!.name;
  const blueprint = {
    name: 'e2e-small',
    spec: { displayName: 'E2E small', description: '', connection, cluster: base, parameters },
    parametersSchema: {},
  };
  const saved: { method: string; body: Record<string, unknown> }[] = [];

  await page.route(/\/api\/connections\/[^/]+\/credentials$/, (route) =>
    json(route, [
      {
        name: CREDENTIAL,
        provider: 'openstack',
        allowedNamespaces: ['team-a'],
        summary: { region: 'RegionOne', cloudName: 'e2e' },
        identity: { apiVersion: 'v1', kind: 'OpenStackClusterIdentity', name: CREDENTIAL },
        secret: { name: CREDENTIAL, namespace: 'capo-system' },
      },
    ]),
  );
  await page.route(/\/credentials\/openstack\/[^/]+\/lookups\/([^/?]+)/, (route) => {
    const kind = /lookups\/([^/?]+)/.exec(route.request().url())![1]!;
    return json(route, { kind, options: options[kind] ?? [] });
  });
  await page.route(/\/api\/blueprints(\/.*)?(\?.*)?$/, (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (req.method() === 'GET' && path === '/api/blueprints') return json(route, [blueprint]);
    if (req.method() === 'GET' && path.endsWith('/clusters')) return json(route, []);
    if (path === '/api/blueprints/preview') {
      return json(route, {
        yaml: 'kind: Cluster',
        objects: [],
        warnings: [],
        blockers: [],
        credentialNamespaceMissing: false,
      });
    }
    if (req.method() === 'PUT' || req.method() === 'POST') {
      const body = req.postDataJSON() as Record<string, unknown>;
      saved.push({ method: req.method(), body });
      return json(route, { ...blueprint, spec: body.spec }, req.method() === 'POST' ? 201 : 200);
    }
    return route.continue();
  });
  return { connection, saved };
}

/** Jumps to the last step of the wizard. */
const lastStep = (page: Page) =>
  page.getByTestId('wizard').locator('.v-stepper-item').last().click();

test.describe('blueprints from the cluster wizard (FP-40)', () => {
  test.skip(!adminPassword, 'set E2E_ADMIN_PASSWORD to run');

  test('an admin edits the base spec of a saved blueprint in the wizard (FP40-F-02, F-03)', async ({
    page,
  }) => {
    const { saved } = await setUp(page);
    await page.goto('/blueprints');
    await page.getByTestId('edit-blueprint-e2e-small').click();
    await page.getByTestId('blueprint-edit-in-wizard').click();

    // The wizard opens filled from the base spec and creates nothing.
    await expect(page).toHaveURL(/\/clusters\/new\?for=blueprint/);
    await expect(page.getByTestId('wizard-blueprint-mode')).toBeVisible();
    const nameField = page.getByTestId('name').getByRole('textbox');
    await expect(nameField).toHaveValue('example');
    await nameField.fill('example-two');

    await lastStep(page);
    await expect(page.getByTestId('create')).toHaveCount(0);
    await page.getByTestId('save-as-blueprint').click();

    // Back in the editor of the same blueprint, with the changed base spec and its parameters.
    await expect(page).toHaveURL(/\/blueprints$/);
    await expect(page.getByText('Edit blueprint e2e-small')).toBeVisible();
    await expect(page.getByText(/example-two/)).toBeVisible();
    await page.getByTestId('blueprint-check').click();
    await expect(page.getByText('Generated YAML with the default parameters')).toBeVisible();
    await page.getByTestId('blueprint-save').click();

    await expect.poll(() => saved.length).toBe(1);
    const { spec } = saved[0]!.body as {
      spec: { cluster: typeof base; parameters: typeof parameters };
    };
    expect(saved[0]!.method).toBe('PUT');
    // Nothing of the base spec was lost on the way through the wizard.
    expect(spec.cluster).toMatchObject({ ...base, name: 'example-two' });
    expect(spec.parameters).toEqual(parameters);
  });

  test('an admin saves a new blueprint from the wizard without creating a cluster (FP40-F-01)', async ({
    page,
  }) => {
    const { connection, saved } = await setUp(page);
    let created = false;
    await page.route(/\/api\/connections\/[^/]+\/clusters$/, (route) => {
      if (route.request().method() === 'POST') created = true;
      return route.continue();
    });

    // Opened for a blueprint after a reload: the editor is gone, so it is a normal wizard.
    await page.goto('/clusters/new?for=blueprint');
    await expect(page.getByTestId('wizard-blueprint-lost')).toBeVisible();

    await page.getByTestId('name').getByRole('textbox').fill('from-wizard');
    await page.getByTestId('provider-openstack').click();
    await expect(page.getByTestId('credential')).toContainText(CREDENTIAL);
    await page.getByTestId('wizard').locator('.v-stepper-item').nth(1).click();
    for (const role of ['control-plane', 'worker']) {
      await page.getByTestId(`size-${role}`).click();
      await page.getByRole('option', { name: 'a4-ram8-disk50' }).first().click();
    }
    await lastStep(page);
    await expect(
      page.getByText('Nothing is created and no cloud resources cost money'),
    ).toBeVisible();
    await page.getByTestId('save-as-blueprint').click();

    await expect(page).toHaveURL(/\/blueprints$/);
    await expect(page.getByText(/from-wizard/)).toBeVisible();
    await page.getByTestId('blueprint-name').getByRole('textbox').fill('e2e-wizard');
    await page.getByTestId('blueprint-check').click();
    await expect(page.getByText('Generated YAML with the default parameters')).toBeVisible();
    await page.getByTestId('blueprint-save').click();

    await expect.poll(() => saved.length).toBe(1);
    const body = saved[0]!.body as {
      name: string;
      spec: { connection: string; cluster: typeof base };
    };
    expect(saved[0]!.method).toBe('POST');
    expect(body.name).toBe('e2e-wizard');
    expect(body.spec.connection).toBe(connection);
    expect(body.spec.cluster).toMatchObject({
      name: 'from-wizard',
      infrastructure: { provider: 'openstack', credentialRef: CREDENTIAL, image: IMAGE },
    });
    expect(created).toBe(false);
  });
});
