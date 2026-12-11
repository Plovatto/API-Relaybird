import {
  INVITE_LABEL_MAX_LENGTH,
  INVITE_ROLES,
  type Invite,
  type Organization,
} from '../../database/schema/index.js';
import { z } from '../../lib/zod.js';
import { OrganizationAccessSchema } from '../auth/auth.model.js';

export const InviteOrganizationParamsSchema = z.object({ orgId: z.uuid() });

export const InviteParamsSchema = InviteOrganizationParamsSchema.extend({ id: z.uuid() });

export const CreateInviteBodySchema = z.object({
  role: z.enum(INVITE_ROLES),
  label: z.string().trim().min(1).max(INVITE_LABEL_MAX_LENGTH).optional(),
});

const InviteSchema = z.object({
  id: z.uuid(),
  role: z.enum(INVITE_ROLES),
  label: z.string().nullable(),
  createdBy: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
});

export const InviteListResponseSchema = z.object({ items: z.array(InviteSchema) });

export const CreateInviteResponseSchema = z.object({
  invite: InviteSchema,
  token: z.string(),
  url: z.url(),
});

export type CreateInviteBody = z.infer<typeof CreateInviteBodySchema>;
export type InviteResponse = z.infer<typeof InviteSchema>;
export type InviteListResponse = z.infer<typeof InviteListResponseSchema>;
export type CreateInviteResponse = z.infer<typeof CreateInviteResponseSchema>;

export const toInviteResponse = (invite: Invite): InviteResponse => ({
  id: invite.id,
  role: invite.role,
  label: invite.label,
  createdBy: invite.createdBy,
  createdAt: invite.createdAt.toISOString(),
  expiresAt: invite.expiresAt.toISOString(),
});

export const InviteTokenParamsSchema = z.object({ token: z.string().min(1).max(200) });

export const InvitePreviewResponseSchema = z.object({
  organizationName: z.string(),
  role: z.enum(INVITE_ROLES),
  label: z.string().nullable(),
  expiresAt: z.iso.datetime(),
});

export const AcceptInviteResponseSchema = OrganizationAccessSchema;

export type InvitePreviewResponse = z.infer<typeof InvitePreviewResponseSchema>;
export type AcceptInviteResponse = z.infer<typeof AcceptInviteResponseSchema>;

export const toInvitePreview = (
  invite: Invite,
  organization: Organization,
): InvitePreviewResponse => ({
  organizationName: organization.name,
  role: invite.role,
  label: invite.label,
  expiresAt: invite.expiresAt.toISOString(),
});
