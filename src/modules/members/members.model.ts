import type { Role } from '../../database/schema/index.js';
import { z } from '../../lib/zod.js';

export const MemberParamsSchema = z.object({ orgId: z.uuid(), memberId: z.uuid() });

export const MembersOrganizationParamsSchema = z.object({ orgId: z.uuid() });

export const ASSIGNABLE_ROLES = ['admin', 'agent'] as const satisfies readonly Role[];

export const UpdateMemberRoleBodySchema = z.object({ role: z.enum(ASSIGNABLE_ROLES) });

export const MemberSchema = z.object({
  id: z.uuid(),
  userId: z.uuid(),
  name: z.string(),
  email: z.string(),
  role: z.enum(['owner', 'admin', 'agent']),
  joinedAt: z.iso.datetime(),
});

export const MemberListResponseSchema = z.object({ items: z.array(MemberSchema) });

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
