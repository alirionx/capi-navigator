import { describe, expect, it } from 'vitest';
import {
  allows,
  BUILTIN_ROLES,
  bindingProblems,
  CreateRoleRequestSchema,
  displayRole,
  hasUserManager,
  isBuiltinRole,
  isScopable,
  NAMESPACE_USER_ROLE,
  PERMISSION_GROUPS,
  PERMISSIONS,
  userBindings,
  type Permission,
  type RolePermissions,
} from './permissions.js';

const roles: RolePermissions = (name) =>
  isBuiltinRole(name)
    ? BUILTIN_ROLES[name].permissions
    : (
        { day2: ['view', 'clusters.change'], platform: ['view', 'providers.manage'] } as Record<
          string,
          Permission[]
        >
      )[name];

describe('permissions (FP-19, ADR-0015)', () => {
  it('lists every permission in exactly one group (FP19-F-09)', () => {
    const grouped = PERMISSION_GROUPS.flatMap((g) => g.permissions);
    expect([...grouped].sort()).toEqual([...PERMISSIONS].sort());
  });

  it('keeps the built-in roles nested: viewer ⊂ operator ⊂ admin (FP19-F-01)', () => {
    const { viewer, operator, admin } = BUILTIN_ROLES;
    expect(viewer.permissions.every((p) => operator.permissions.includes(p))).toBe(true);
    expect(operator.permissions.every((p) => admin.permissions.includes(p))).toBe(true);
    expect(admin.permissions).toEqual(PERMISSIONS);
  });

  it('adds clusters.order to operator and admin and makes it scopable (FP40-F-06)', () => {
    expect(BUILTIN_ROLES.operator.permissions).toContain('clusters.order');
    expect(BUILTIN_ROLES.viewer.permissions).not.toContain('clusters.order');
    expect(isScopable('clusters.order')).toBe(true);
    const orderer = [{ role: 'orderer', connections: ['home'], namespaces: ['team-a'] }];
    const custom: RolePermissions = (n) =>
      n === 'orderer' ? ['view', 'clusters.order'] : roles(n);
    const scope = { connection: 'home', namespace: 'team-a' };
    expect(allows(orderer, custom, 'clusters.order', scope)).toBe(true);
    expect(allows(orderer, custom, 'clusters.create', scope)).toBe(false);
    expect(allows(orderer, custom, 'clusters.order', { ...scope, namespace: 'team-b' })).toBe(
      false,
    );
  });

  it('grants unlimited assignments everywhere', () => {
    const op = [{ role: 'operator' }];
    expect(allows(op, roles, 'clusters.delete', { connection: 'home', namespace: 'x' })).toBe(true);
    expect(allows(op, roles, 'providers.manage', { connection: 'home' })).toBe(false);
    expect(allows([{ role: 'admin' }], roles, 'users.manage')).toBe(true);
  });

  it('limits scopable permissions to connections and namespaces (FP19-F-03)', () => {
    const teamA = [{ role: 'operator', connections: ['home'], namespaces: ['team-a'] }];
    expect(
      allows(teamA, roles, 'clusters.change', { connection: 'home', namespace: 'team-a' }),
    ).toBe(true);
    expect(
      allows(teamA, roles, 'clusters.change', { connection: 'home', namespace: 'team-b' }),
    ).toBe(false);
    expect(allows(teamA, roles, 'nodes.shell', { connection: 'aws', namespace: 'team-a' })).toBe(
      false,
    );
    // Endpoints of a connection without namespace (e.g. cloud lookups): any namespace there.
    expect(allows(teamA, roles, 'clusters.create', { connection: 'home' })).toBe(true);
    expect(allows(teamA, roles, 'clusters.create', { connection: 'aws' })).toBe(false);
    // An empty or forged namespace never counts as "somewhere".
    expect(allows(teamA, roles, 'clusters.create', { connection: 'home', namespace: '' })).toBe(
      false,
    );
    // Endpoints without connection (e.g. chart browsing).
    expect(allows(teamA, roles, 'addons.manage')).toBe(true);
  });

  it('never grants platform permissions from limited assignments', () => {
    const limitedAdmin = [{ role: 'admin', namespaces: ['team-a'] }];
    expect(allows(limitedAdmin, roles, 'users.manage')).toBe(false);
    expect(allows(limitedAdmin, roles, 'clusters.delete', { namespace: 'team-a' })).toBe(true);
    expect(bindingProblems(limitedAdmin, roles)).toEqual([
      expect.stringMatching(
        /Role "admin" contains presets.manage, .*users.manage, backup.manage, which can only/,
      ),
    ]);
    expect(bindingProblems([{ role: 'platform', connections: ['home'] }], roles)).toHaveLength(1);
    expect(bindingProblems([{ role: 'operator', namespaces: ['team-a'] }], roles)).toEqual([]);
  });

  it('lets every assignment read, everywhere (FP19-F-04)', () => {
    const teamA = [{ role: 'day2', connections: ['home'], namespaces: ['team-a'] }];
    expect(allows(teamA, roles, 'view', { connection: 'aws', namespace: 'other' })).toBe(true);
    expect(
      allows(teamA, roles, 'clusters.delete', { connection: 'home', namespace: 'team-a' }),
    ).toBe(false);
  });

  it('gives namespace users no permission at all, not even view (FP37-F-01)', () => {
    const user = [{ role: NAMESPACE_USER_ROLE }];
    for (const p of PERMISSIONS) {
      expect(allows(user, roles, p), p).toBe(false);
      expect(allows(user, roles, p, { connection: 'home', namespace: 'team-a' }), p).toBe(false);
    }
    expect(bindingProblems(user, roles)).toEqual([]);
    expect(hasUserManager([{ disabled: false, bindings: user }], roles)).toBe(false);
    // Together with another role, that role counts.
    expect(allows([...user, { role: 'viewer' }], roles, 'view')).toBe(true);
  });

  it('keeps the name of the namespace user role and shows it only without other roles', () => {
    expect(isBuiltinRole(NAMESPACE_USER_ROLE)).toBe(true);
    expect(
      CreateRoleRequestSchema.safeParse({
        name: NAMESPACE_USER_ROLE,
        displayName: 'x',
        permissions: [],
      }).success,
    ).toBe(false);
    expect(displayRole([{ role: NAMESPACE_USER_ROLE }])).toBe(NAMESPACE_USER_ROLE);
    expect(displayRole([{ role: NAMESPACE_USER_ROLE }, { role: 'operator' }])).toBe('operator');
    expect(displayRole([])).toBe('viewer');
  });

  it('combines several assignments', () => {
    const user = [{ role: 'viewer' }, { role: 'operator', namespaces: ['team-a', 'team-b'] }];
    expect(allows(user, roles, 'clusters.create', { connection: 'x', namespace: 'team-b' })).toBe(
      true,
    );
    expect(allows(user, roles, 'clusters.create', { connection: 'x', namespace: 'prod' })).toBe(
      false,
    );
  });

  it('grants nothing for unknown roles or no assignments', () => {
    expect(allows([{ role: 'deleted-role' }], roles, 'view')).toBe(false);
    expect(allows([], roles, 'view')).toBe(false);
    expect(bindingProblems([{ role: 'deleted-role' }], roles)).toEqual([
      'Role "deleted-role" does not exist',
    ]);
  });

  it('reads users from before FP-19 as one unlimited assignment (FP19-F-07)', () => {
    expect(userBindings({ role: 'operator' })).toEqual([{ role: 'operator' }]);
    expect(userBindings({ role: 'admin', bindings: [{ role: 'viewer' }] })).toEqual([
      { role: 'viewer' },
    ]);
    expect(userBindings({})).toEqual([]);
    // Removing every assignment must not bring the legacy role back.
    expect(userBindings({ role: 'admin', bindings: [] })).toEqual([]);
  });
});
