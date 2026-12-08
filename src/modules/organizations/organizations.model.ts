import { LOCALES, type Organization, type Role } from '../../database/schema/index.js';
import { z } from '../../lib/zod.js';
import {
  ORGANIZATION_NAME_MAX_LENGTH,
  ORGANIZATION_NAME_MIN_LENGTH,
  OrganizationSummarySchema,
} from '../auth/auth.model.js';

export const DEFAULT_TIMEZONE = 'America/Sao_Paulo';
export const MAX_OWNED_ORGANIZATIONS = 3;
export const MAX_JOINED_ORGANIZATIONS = 10;

const SUPPORTED_TIMEZONES = new Set<string>([...Intl.supportedValuesOf('timeZone'), 'UTC']);

const OrganizationNameSchema = z
  .string()
  .trim()
  .min(ORGANIZATION_NAME_MIN_LENGTH)
  .max(ORGANIZATION_NAME_MAX_LENGTH);

const TimezoneSchema = z.string().refine((value) => SUPPORTED_TIMEZONES.has(value));

export const CreateOrganizationBodySchema = z.object({ name: OrganizationNameSchema });

export const UpdateOrganizationBodySchema = z
  .object({
    name: OrganizationNameSchema.optional(),
    timezone: TimezoneSchema.optional(),
    defaultLocale: z.enum(LOCALES).optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined));

export const OrganizationParamsSchema = z.object({ orgId: z.uuid() });

export const OrganizationResponseSchema = OrganizationSummarySchema;

export type CreateOrganizationBody = z.infer<typeof CreateOrganizationBodySchema>;
export type UpdateOrganizationBody = z.infer<typeof UpdateOrganizationBodySchema>;
export type OrganizationResponse = z.infer<typeof OrganizationResponseSchema>;

export interface OrganizationMembership {
  membershipId: string;
  role: Role;
  organization: Organization;
}
