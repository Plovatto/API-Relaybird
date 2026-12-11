import type { Role } from '../database/schema/index.js';

export const PERMISSION_KEYS = [
  'org:read',
  'org:write',
  'org:delete',
  'org:transfer',
  'members:read',
  'members:write',
  'documents:read',
  'documents:write',
  'assistant:read',
  'assistant:write',
  'assistant:test',
  'widget:write',
  'conversations:read',
  'conversations:handle',
  'conversations:export',
  'conversations:delete',
  'analytics:read',
  'billing:read',
  'billing:manage',
  'webhooks:write',
  'audit:read',
] as const;

export type PermissionKey = (typeof PERMISSION_KEYS)[number];

const ALL_ROLES = ['owner', 'admin', 'agent'] as const satisfies readonly Role[];
const OWNER_AND_ADMIN = ['owner', 'admin'] as const satisfies readonly Role[];
const OWNER_ONLY = ['owner'] as const satisfies readonly Role[];

export const PERMISSION_MATRIX: Readonly<Record<PermissionKey, readonly Role[]>> = {
  'org:read': OWNER_AND_ADMIN,
  'org:write': OWNER_AND_ADMIN,
  'org:delete': OWNER_ONLY,
  'org:transfer': OWNER_ONLY,
  'members:read': OWNER_AND_ADMIN,
  'members:write': OWNER_AND_ADMIN,
  'documents:read': ALL_ROLES,
  'documents:write': OWNER_AND_ADMIN,
  'assistant:read': OWNER_AND_ADMIN,
  'assistant:write': OWNER_AND_ADMIN,
  'assistant:test': ALL_ROLES,
  'widget:write': OWNER_AND_ADMIN,
  'conversations:read': ALL_ROLES,
  'conversations:handle': ALL_ROLES,
  'conversations:export': OWNER_AND_ADMIN,
  'conversations:delete': OWNER_AND_ADMIN,
  'analytics:read': ALL_ROLES,
  'billing:read': OWNER_AND_ADMIN,
  'billing:manage': OWNER_ONLY,
  'webhooks:write': OWNER_AND_ADMIN,
  'audit:read': OWNER_AND_ADMIN,
};

export const can = (role: Role, key: PermissionKey): boolean =>
  PERMISSION_MATRIX[key].includes(role);

export const permissionsFor = (role: Role): PermissionKey[] =>
  PERMISSION_KEYS.filter((key) => can(role, key));

export const canInviteRole = (actor: Role, invitedRole: Role): boolean =>
  can(actor, 'members:write') && invitedRole !== 'owner';

export const canManageMember = (actor: Role, target: Role): boolean =>
  can(actor, 'members:write') && target !== 'owner' && (actor === 'owner' || target === 'agent');
