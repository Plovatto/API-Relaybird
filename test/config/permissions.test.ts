import { describe, expect, it } from 'vitest';
import {
  can,
  canInviteRole,
  canManageMember,
  PERMISSION_KEYS,
  PERMISSION_MATRIX,
  permissionsFor,
  type PermissionKey,
} from '../../src/config/permissions.js';
import { ROLES, type Role } from '../../src/database/schema/index.js';

const ALL: Role[] = ['owner', 'admin', 'agent'];
const OWNER_AND_ADMIN: Role[] = ['owner', 'admin'];
const OWNER_ONLY: Role[] = ['owner'];

const SPEC_MATRIX: Record<PermissionKey, Role[]> = {
  'org:read': OWNER_AND_ADMIN,
  'org:write': OWNER_AND_ADMIN,
  'org:delete': OWNER_ONLY,
  'org:transfer': OWNER_ONLY,
  'members:read': OWNER_AND_ADMIN,
  'members:write': OWNER_AND_ADMIN,
  'documents:read': ALL,
  'documents:write': OWNER_AND_ADMIN,
  'assistant:read': OWNER_AND_ADMIN,
  'assistant:write': OWNER_AND_ADMIN,
  'assistant:test': ALL,
  'widget:write': OWNER_AND_ADMIN,
  'conversations:read': ALL,
  'conversations:handle': ALL,
  'conversations:export': OWNER_AND_ADMIN,
  'conversations:delete': OWNER_AND_ADMIN,
  'analytics:read': ALL,
  'billing:read': OWNER_AND_ADMIN,
  'billing:manage': OWNER_ONLY,
  'webhooks:write': OWNER_AND_ADMIN,
  'audit:read': OWNER_AND_ADMIN,
};

const specCases = (Object.keys(SPEC_MATRIX) as PermissionKey[]).flatMap((key) =>
  ROLES.map((role) => ({ key, role, allowed: SPEC_MATRIX[key].includes(role) })),
);

describe('permission matrix', () => {
  it.each(specCases)(
    'SEG-02 permission matrix matches the SPEC table: $role $key allowed=$allowed',
    ({ key, role, allowed }) => {
      expect(can(role, key)).toBe(allowed);
    },
  );

  it('SEG-02 the table has exactly the keys of the SPEC table, none missing and none extra', () => {
    expect([...PERMISSION_KEYS].sort()).toEqual(Object.keys(SPEC_MATRIX).sort());
    expect(Object.keys(PERMISSION_MATRIX).sort()).toEqual(Object.keys(SPEC_MATRIX).sort());
  });

  it('SEG-02 the table lists only known roles', () => {
    for (const roles of Object.values(PERMISSION_MATRIX)) {
      for (const role of roles) expect(ROLES).toContain(role);
    }
  });

  it('SEG-02 the owner holds every permission', () => {
    expect(permissionsFor('owner')).toEqual([...PERMISSION_KEYS]);
  });

  it('SEG-02 the admin never holds the owner-only permissions', () => {
    const adminKeys = permissionsFor('admin');
    expect(adminKeys).not.toContain('org:delete');
    expect(adminKeys).not.toContain('org:transfer');
    expect(adminKeys).not.toContain('billing:manage');
  });

  it('SEG-02 the agent only handles conversations, reads documents, tests the assistant and sees analytics', () => {
    expect(permissionsFor('agent')).toEqual([
      'documents:read',
      'assistant:test',
      'conversations:read',
      'conversations:handle',
      'analytics:read',
    ]);
  });

  it('SEG-02 permissionsFor agrees with can for every role and key', () => {
    for (const role of ROLES) {
      expect(permissionsFor(role)).toEqual(PERMISSION_KEYS.filter((key) => can(role, key)));
    }
  });
});

describe('invite and member rules', () => {
  const inviteCases: { actor: Role; invited: Role; allowed: boolean }[] = [
    { actor: 'owner', invited: 'owner', allowed: false },
    { actor: 'owner', invited: 'admin', allowed: true },
    { actor: 'owner', invited: 'agent', allowed: true },
    { actor: 'admin', invited: 'owner', allowed: false },
    { actor: 'admin', invited: 'admin', allowed: true },
    { actor: 'admin', invited: 'agent', allowed: true },
    { actor: 'agent', invited: 'owner', allowed: false },
    { actor: 'agent', invited: 'admin', allowed: false },
    { actor: 'agent', invited: 'agent', allowed: false },
  ];

  it.each(inviteCases)(
    'SEG-02 canInviteRole follows RN-03: $actor inviting $invited allowed=$allowed',
    ({ actor, invited, allowed }) => {
      expect(canInviteRole(actor, invited)).toBe(allowed);
    },
  );

  const manageCases: { actor: Role; target: Role; allowed: boolean }[] = [
    { actor: 'owner', target: 'owner', allowed: false },
    { actor: 'owner', target: 'admin', allowed: true },
    { actor: 'owner', target: 'agent', allowed: true },
    { actor: 'admin', target: 'owner', allowed: false },
    { actor: 'admin', target: 'admin', allowed: false },
    { actor: 'admin', target: 'agent', allowed: true },
    { actor: 'agent', target: 'owner', allowed: false },
    { actor: 'agent', target: 'admin', allowed: false },
    { actor: 'agent', target: 'agent', allowed: false },
  ];

  it.each(manageCases)(
    'SEG-02 canManageMember follows RN-03: $actor managing $target allowed=$allowed',
    ({ actor, target, allowed }) => {
      expect(canManageMember(actor, target)).toBe(allowed);
    },
  );

  it('RN-03 covers every pair of roles', () => {
    expect(inviteCases).toHaveLength(ROLES.length * ROLES.length);
    expect(manageCases).toHaveLength(ROLES.length * ROLES.length);
  });
});
