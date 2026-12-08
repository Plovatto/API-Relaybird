import type { Organization, Role } from '../../database/schema/index.js';
import { z } from '../../lib/zod.js';
import { OrganizationSummarySchema } from '../auth/auth.model.js';

export const OrganizationParamsSchema = z.object({ orgId: z.uuid() });

export const OrganizationResponseSchema = OrganizationSummarySchema;

export type OrganizationResponse = z.infer<typeof OrganizationResponseSchema>;

export interface OrganizationMembership {
  membershipId: string;
  role: Role;
  organization: Organization;
}
