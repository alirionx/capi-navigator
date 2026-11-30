import { describe, expect, it } from 'vitest';
import {
  allows,
  BUILTIN_ROLES,
  hasRole,
  ROLES,
  type Role,
  type RolePermissions,
} from '@capi-navigator/shared';
import { listRoutes } from '../testing/routes.js';
import baseline from './route-access.baseline.json' with { type: 'json' };
import { PERMISSION_KEY, PUBLIC_KEY, type PermissionRule } from './decorators.js';

const builtin: RolePermissions = (r) => BUILTIN_ROLES[r as Role]?.permissions;
const meta = <T>(key: string, ...targets: object[]): T | undefined =>
  targets.map((t) => Reflect.getMetadata(key, t) as T | undefined).find((v) => v !== undefined);

/**
 * FP19-F-01: the built-in roles keep exactly the access of FP-1. The baseline holds the minimum
 * role of every endpoint before FP-19 ("public" for endpoints without session).
 */
describe('endpoint permissions (FP19-F-01, FP19-F-05)', async () => {
  const routes = await listRoutes();
  // Endpoints added since: the built-in roles get the access stated here.
  const added: Record<string, Role | 'public'> = {
    'GET /api/openapi.json': 'public',
    'GET /api/users/:username/tokens': 'admin',
    'POST /api/users/:username/tokens': 'admin',
    'DELETE /api/users/:username/tokens/:id': 'admin',
    'GET /api/roles': 'admin',
    'POST /api/roles': 'admin',
    'PATCH /api/roles/:name': 'admin',
    'DELETE /api/roles/:name': 'admin',
    // FP-14: OpenID Connect sign-in and group mappings.
    'GET /api/auth/options': 'public',
    'GET /api/auth/oidc/login': 'public',
    'GET /api/auth/oidc/callback': 'public',
    'GET /api/oidc-groups': 'admin',
    'GET /api/oidc-groups/sign-ins': 'admin',
    'POST /api/oidc-groups': 'admin',
    'PATCH /api/oidc-groups/:name': 'admin',
    'DELETE /api/oidc-groups/:name': 'admin',
    'GET /api/auth-settings': 'admin',
    'PUT /api/auth-settings/oidc': 'admin',
    'POST /api/auth-settings/oidc/test': 'admin',
    // FP-30: manifest add-ons, with the access of the Helm add-ons.
    'GET /api/connections/:connection/addons/manifest-chart': 'viewer',
    'POST /api/connections/:connection/addons/manifests/preview': 'operator',
    'PUT /api/connections/:connection/addons/manifests/:namespace/:name': 'operator',
    // FP29-F-17: what the internal registry must hold, nothing secret in it.
    'GET /api/connections/:connection/clusters/:namespace/:name/registry-contents': 'viewer',
    'GET /api/connections/:connection/clusters/:namespace/:name/hosted-tenants': 'viewer',
    'GET /api/connections/:connection/clusters/:namespace/:name/hosted-control-plane': 'viewer',
    // FP18-F-07: logs may contain secrets, so not for viewers (ADR-0036).
    'GET /api/connections/:connection/clusters/:namespace/:name/logs': 'operator',
    // FP-34: cluster blueprints; creating from one needs clusters.order or clusters.create.
    'GET /api/blueprints': 'viewer',
    'POST /api/blueprints/preview': 'admin',
    'POST /api/blueprints': 'admin',
    'GET /api/blueprints/:name': 'viewer',
    'PUT /api/blueprints/:name': 'admin',
    'DELETE /api/blueprints/:name': 'admin',
    'GET /api/blueprints/:name/clusters': 'viewer',
    'POST /api/blueprints/:blueprint/clusters': 'operator',
    // FP-36: managed namespaces; tokens need clusters.access (ADR-0040).
    'GET /api/connections/:connection/clusters/:namespace/:name/namespaces': 'viewer',
    'GET /api/connections/:connection/clusters/:namespace/:name/namespaces/people': 'operator',
    'POST /api/connections/:connection/clusters/:namespace/:name/namespaces/preview': 'operator',
    'PUT /api/connections/:connection/clusters/:namespace/:name/namespaces/:workloadNamespace':
      'operator',
    'DELETE /api/connections/:connection/clusters/:namespace/:name/namespaces/:workloadNamespace':
      'operator',
    'POST /api/connections/:connection/clusters/:namespace/:name/namespaces/:workloadNamespace/delete':
      'operator',
    'POST /api/connections/:connection/clusters/:namespace/:name/namespaces/:workloadNamespace/accounts/:account/tokens':
      'operator',
    'DELETE /api/connections/:connection/clusters/:namespace/:name/namespaces/:workloadNamespace/tokens/:token':
      'operator',
    // FP-37: for every signed-in person; what is returned follows from the assignments (ADR-0041).
    'GET /api/my/namespaces': 'viewer',
    'GET /api/my/namespaces/:connection/:namespace/:name/:workloadNamespace/dashboard': 'viewer',
    'POST /api/my/namespaces/:connection/:namespace/:name/:workloadNamespace/accounts/:account/tokens':
      'viewer',
    'DELETE /api/my/namespaces/:connection/:namespace/:name/:workloadNamespace/tokens/:token':
      'viewer',
    // FP-38: backups hold every credential of the app, so admin only (FP38-F-06).
    'GET /api/backup/settings': 'admin',
    'PUT /api/backup/settings': 'admin',
    'GET /api/backup/preview': 'admin',
    'POST /api/backup': 'admin',
    'POST /api/backup/s3/test': 'admin',
    'POST /api/backup/s3/run': 'admin',
    // FP-39: management cluster backups hold their CAs and cloud credentials (FP39-F-09).
    'GET /api/backup/management/:connection/preview': 'admin',
    'POST /api/backup/management/:connection': 'admin',
  };
  const expected = { ...(baseline as Record<string, string>), ...added };

  it('covers every endpoint, and every endpoint has an access rule', () => {
    expect(routes.map((r) => r.route).sort()).toEqual(Object.keys(expected).sort());
    for (const r of routes) {
      const rule = meta<PermissionRule>(PERMISSION_KEY, r.handler, r.controller);
      const isPublic = meta<boolean>(PUBLIC_KEY, r.handler, r.controller);
      expect(isPublic || rule, `${r.route} has no access rule`).toBeTruthy();
    }
  });

  it.each(ROLES)('gives the built-in role %s exactly its FP-1 access', (role) => {
    const differences: string[] = [];
    for (const r of routes) {
      const before = expected[r.route]!;
      if (before === 'public') {
        if (!meta<boolean>(PUBLIC_KEY, r.handler, r.controller))
          differences.push(`${r.route}: no longer public`);
        continue;
      }
      const rule = meta<PermissionRule>(PERMISSION_KEY, r.handler, r.controller)!;
      const now =
        rule.signedIn === true ||
        rule.anyOf.some((p) => allows([{ role }], builtin, p, { connection: 'c', namespace: 'n' }));
      if (now !== hasRole(role, before as Role)) {
        differences.push(`${r.route}: was ${before}, now ${now ? 'allowed' : 'denied'}`);
      }
    }
    expect(differences).toEqual([]);
  });

  it('takes the namespace of create requests from the body', () => {
    const create = routes.find((r) => r.route === 'POST /api/connections/:connection/clusters')!;
    expect(meta<PermissionRule>(PERMISSION_KEY, create.handler)).toEqual({
      anyOf: ['clusters.create'],
      namespaceFromBody: 'spec.namespace',
    });
  });

  it('lets blueprint admins use the wizard: cloud lookups and the preview (FP40-F-04)', () => {
    const rule = (route: string) =>
      meta<PermissionRule>(PERMISSION_KEY, routes.find((r) => r.route === route)!.handler)!;
    expect(
      rule('GET /api/connections/:connection/credentials/:provider/:name/lookups/:kind').anyOf,
    ).toEqual(['clusters.create', 'clusters.change', 'blueprints.manage']);
    expect(rule('POST /api/connections/:connection/clusters/preview')).toEqual({
      anyOf: ['clusters.create', 'blueprints.manage'],
      namespaceFromBody: 'spec.namespace',
    });
    // Creating stays with clusters.create.
    expect(rule('POST /api/connections/:connection/clusters').anyOf).toEqual(['clusters.create']);
  });

  it('lets clusters.order create from blueprints only, not through the wizard (FP40-F-06)', () => {
    const orderOnly: RolePermissions = () => ['view', 'clusters.order'];
    const scope = { connection: 'c', namespace: 'n' };
    const allowed = routes
      .filter((r) => {
        const rule = meta<PermissionRule>(PERMISSION_KEY, r.handler, r.controller);
        return (
          rule &&
          !rule.signedIn &&
          !rule.anyOf.includes('view') &&
          rule.anyOf.some((p) => allows([{ role: 'orderer' }], orderOnly, p, scope))
        );
      })
      .map((r) => r.route);
    expect(allowed).toEqual(['POST /api/blueprints/:blueprint/clusters']);
    expect(
      meta<PermissionRule>(
        PERMISSION_KEY,
        routes.find((r) => r.route === 'POST /api/blueprints/:blueprint/clusters')!.handler,
      ),
    ).toEqual({ anyOf: ['clusters.order', 'clusters.create'], scopeFromBlueprint: 'blueprint' });
  });
});
