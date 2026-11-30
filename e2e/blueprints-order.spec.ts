import { expect, test, type Page, type Route } from '@playwright/test';

// Clusters from blueprints in the UI (FP-40 part 2, FP40-F-07 to F-09). Blueprints and the order
// are answered by fixtures, so the test creates nothing and needs no cloud; it needs an admin
// account and one management cluster connection:
//   E2E_ADMIN_PASSWORD=... pnpm test:e2e e2e/blueprints-order.spec.ts
const adminUser = process.env.E2E_ADMIN_USER ?? 'admin';
const adminPassword = process.env.E2E_ADMIN_PASSWORD;

const cluster = {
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
    credentialRef: 'e2e-openstack',
    image: '6f1b2a3c-0d4e-4f5a-8b6c-7d8e9fa0b1c2',
    externalNetwork: '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
    network: { nodeCidr: '10.6.0.0/24' },
  },
};
const parameters = {
  workerCounts: [{ pool: 'default', min: 1, max: 3 }],
  machineSizes: [{ pool: 'default', choices: ['a4-ram8-disk50', 'a8-ram16-disk80'] }],
};

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

/**
 * Signs in and answers the blueprints from fixtures; `orderOnly` makes the session one with only
 * view and clusters.order in team-a. Returns the orders sent.
 */
async function setUp(page: Page, orderOnly = false) {
  await page.goto('/login');
  await page.getByLabel('Username').fill(adminUser);
  await page.getByLabel('Password', { exact: true }).fill(adminPassword!);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/\/login/);
  const connections = (await (await page.request.get('/api/connections')).json()) as {
    name: string;
  }[];
  const connection = connections[0]!.name;
  const blueprint = (name: string, namespace: string) => ({
    name,
    spec: {
      displayName: `E2E ${name}`,
      description: 'A small cluster for tests',
      connection,
      cluster: { ...cluster, namespace },
      parameters,
    },
    parametersSchema: {},
  });
  const orders: { name: string; body: Record<string, unknown> }[] = [];

  if (orderOnly) {
    await page.route('**/api/auth/me', (route) =>
      json(route, {
        username: adminUser,
        role: 'viewer',
        bindings: [
          { role: 'viewer', permissions: ['view'] },
          {
            role: 'orderer',
            permissions: ['view', 'clusters.order'],
            connections: [connection],
            namespaces: ['team-a'],
          },
        ],
        mustChangePassword: false,
        source: 'local',
      }),
    );
  }
  await page.route(/\/api\/blueprints(\/.*)?(\?.*)?$/, (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (req.method() === 'GET' && path === '/api/blueprints') {
      return json(route, [blueprint('e2e-small', 'team-a'), blueprint('e2e-other', 'team-b')]);
    }
    const m = /^\/api\/blueprints\/([^/]+)\/clusters$/.exec(path);
    if (m && req.method() === 'POST') {
      const body = req.postDataJSON() as Record<string, unknown>;
      orders.push({ name: m[1]!, body });
      if (body.name === 'taken') {
        return json(
          route,
          {
            statusCode: 400,
            message: 'The request does not fit the blueprint',
            fieldErrors: { name: ['Already used in this namespace'] },
          },
          400,
        );
      }
      return json(
        route,
        {
          name: body.name,
          namespace: 'team-a',
          phase: 'Provisioning',
          ready: false,
          labels: {},
          managed: true,
          blueprint: m[1],
        },
        201,
      );
    }
    return route.continue();
  });
  // The detail view after the order: no such cluster in the management cluster.
  await page.route(/\/api\/connections\/[^/]+\/clusters\/team-a\/shop(\/.*)?$/, (route) =>
    json(route, { statusCode: 404, message: 'Not found' }, 404),
  );
  return { connection, orders };
}

test.describe('clusters from blueprints in the UI (FP-40)', () => {
  test.skip(!adminPassword, 'set E2E_ADMIN_PASSWORD to run');

  test('an admin chooses between blueprint and wizard (FP40-F-07)', async ({ page }) => {
    await setUp(page);
    await page.goto('/clusters');
    await page.getByTestId('new-cluster').click();
    await expect(page.getByTestId('new-cluster-custom')).toBeVisible();
    await page.getByTestId('new-cluster-blueprint').click();
    await expect(page).toHaveURL(/\/clusters\/order$/);
    await expect(page.getByTestId('order-card-e2e-small')).toBeVisible();
    await expect(page.getByTestId('order-card-e2e-other')).toBeVisible();
    await expect(page.getByTestId('order-custom')).toBeVisible();
  });

  test('a person with only clusters.order orders a cluster without preview (FP40-F-06, F-08, F-09)', async ({
    page,
  }) => {
    const { orders } = await setUp(page, true);
    await page.goto('/clusters');
    // Only ordering: the button leads straight to the blueprints of the own namespace.
    await page.getByTestId('new-cluster').click();
    await expect(page).toHaveURL(/\/clusters\/order$/);
    await expect(page.getByTestId('order-card-e2e-small')).toBeVisible();
    await expect(page.getByTestId('order-card-e2e-other')).toHaveCount(0);
    await expect(page.getByTestId('order-custom')).toHaveCount(0);

    await page.getByTestId('order-e2e-small').click();
    await expect(page.getByTestId('order-fixed')).toContainText('team-a');
    await expect(page.getByTestId('order-fixed')).toContainText('e2e-openstack');
    await expect(page.getByTestId('order-notice')).toContainText('without a YAML preview');

    // Checked like the API: outside the limits, a taken name from the API.
    await page.getByTestId('order-name').getByRole('textbox').fill('taken');
    await page.getByTestId('order-workers-default').getByRole('spinbutton').fill('5');
    await expect(page.getByTestId('order-pool-default')).toContainText('<=3');
    await page.getByTestId('order-workers-default').getByRole('spinbutton').fill('3');
    await page.getByTestId('order-submit').click();
    await expect(page.getByText('Already used in this namespace')).toBeVisible();

    await page.getByTestId('order-name').getByRole('textbox').fill('shop');
    await page.getByTestId('order-size-default').click();
    await page.getByRole('option', { name: 'a8-ram16-disk80' }).click();
    await page.getByRole('combobox', { name: 'Additional labels' }).fill('team=shop');
    await page.getByRole('combobox', { name: 'Additional labels' }).press('Enter');
    await page.getByTestId('order-submit').click();

    await expect(page).toHaveURL(/\/clusters\/team-a\/shop$/);
    expect(orders.at(-1)).toEqual({
      name: 'e2e-small',
      body: {
        name: 'shop',
        parameters: { workerPools: { default: { replicas: 3, machineSize: 'a8-ram16-disk80' } } },
        labels: { team: 'shop' },
      },
    });
  });
});
