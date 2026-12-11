import { PERMISSION_KEYS } from '../../config/permissions.js';
import { LOCALES, PLANS, ROLES, THEMES } from '../../database/schema/index.js';
import { z } from '../../lib/zod.js';

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;
export const ORGANIZATION_NAME_MIN_LENGTH = 2;
export const ORGANIZATION_NAME_MAX_LENGTH = 60;

export const NameSchema = z.string().trim().min(2).max(80);
export const NewPasswordSchema = z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH);

export const SignupBodySchema = z.object({
  name: NameSchema,
  email: z.string().trim().toLowerCase().check(z.email()).max(254),
  password: NewPasswordSchema,
  organizationName: z
    .string()
    .trim()
    .min(ORGANIZATION_NAME_MIN_LENGTH)
    .max(ORGANIZATION_NAME_MAX_LENGTH)
    .optional(),
});

export const LoginBodySchema = z.object({
  email: z.string().trim().toLowerCase().min(1).max(254),
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
});

export const UserSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  name: z.string(),
  locale: z.enum(LOCALES),
  theme: z.enum(THEMES),
  isDemo: z.boolean(),
});

export const OrganizationSummarySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  slug: z.string(),
  timezone: z.string(),
  defaultLocale: z.enum(LOCALES),
  plan: z.enum(PLANS),
  isDemo: z.boolean(),
});

export const OrganizationAccessSchema = z.object({
  organization: OrganizationSummarySchema,
  role: z.enum(ROLES),
  permissions: z.array(z.enum(PERMISSION_KEYS)),
});

const MembershipSchema = OrganizationAccessSchema.extend({
  membershipId: z.uuid(),
  displayName: z.string(),
});

export const SignupResponseSchema = z.object({
  user: UserSchema,
  organization: OrganizationSummarySchema,
  recoveryCodes: z.array(z.string()),
});

export const LoginResponseSchema = z.object({
  user: UserSchema,
});

export const DemoLoginResponseSchema = z.object({
  user: UserSchema,
  organizationId: z.uuid(),
});

export const MeResponseSchema = z.object({
  user: UserSchema,
  memberships: z.array(MembershipSchema),
});

export type SignupBody = z.infer<typeof SignupBodySchema>;
export type LoginBody = z.infer<typeof LoginBodySchema>;
export type LoginResponse = z.infer<typeof LoginResponseSchema>;
export type DemoLoginResponse = z.infer<typeof DemoLoginResponseSchema>;
export type UserProfile = z.infer<typeof UserSchema>;
export type OrganizationSummary = z.infer<typeof OrganizationSummarySchema>;
export type SignupResponse = z.infer<typeof SignupResponseSchema>;
export type MeResponse = z.infer<typeof MeResponseSchema>;

export interface ClientContext {
  userAgent?: string | undefined;
  ip?: string | undefined;
}

export interface AuthContext {
  userId: string;
  sessionId: string;
  isDemo: boolean;
}
