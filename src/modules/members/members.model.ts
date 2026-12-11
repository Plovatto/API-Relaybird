import { DISPLAY_NAME_MAX_LENGTH } from '../../config/conversations.js';
import type { Role } from '../../database/schema/index.js';
import { z } from '../../lib/zod.js';

export const MemberParamsSchema = z.object({ orgId: z.uuid(), memberId: z.uuid() });

export const MembersOrganizationParamsSchema = z.object({ orgId: z.uuid() });

const ASSIGNABLE_ROLES = ['admin', 'agent'] as const satisfies readonly Role[];

export const UpdateMemberRoleBodySchema = z.object({ role: z.enum(ASSIGNABLE_ROLES) });

export const UpdateOwnDisplayNameBodySchema = z.object({
  displayName: z.string().trim().min(1).max(DISPLAY_NAME_MAX_LENGTH).nullable(),
});

export const OwnMembershipSchema = z.object({
  membershipId: z.uuid(),
  displayName: z.string(),
});

export const MemberSchema = z.object({
  id: z.uuid(),
  userId: z.uuid(),
  name: z.string(),
  email: z.string(),
  role: z.enum(['owner', 'admin', 'agent']),
  joinedAt: z.iso.datetime(),
});

export const MemberListResponseSchema = z.object({ items: z.array(MemberSchema) });

export type OwnMembershipResponse = z.infer<typeof OwnMembershipSchema>;
export type MemberResponse = z.infer<typeof MemberSchema>;
export type MemberListResponse = z.infer<typeof MemberListResponseSchema>;
export type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];

export interface MemberRecord {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: Role;
  createdAt: Date;
}

export interface MemberActor {
  userId: string;
  membershipId: string;
  role: Role;
  organizationId: string;
  ip: string | undefined;
}
