import { LOCALES, THEMES } from '../../database/schema/index.js';
import { z } from '../../lib/zod.js';
import { NameSchema, NewPasswordSchema, PASSWORD_MAX_LENGTH, UserSchema } from './auth.model.js';

export const UpdateProfileBodySchema = z
  .object({
    name: NameSchema,
    locale: z.enum(LOCALES),
    theme: z.enum(THEMES),
  })
  .partial()
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    error: 'At least one field is required.',
  });

export const ChangePasswordBodySchema = z.object({
  currentPassword: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  newPassword: NewPasswordSchema,
});

export const ProfileResponseSchema = z.object({ user: UserSchema });

export type UpdateProfileBody = z.infer<typeof UpdateProfileBodySchema>;
export type ChangePasswordBody = z.infer<typeof ChangePasswordBodySchema>;
export type ProfileResponse = z.infer<typeof ProfileResponseSchema>;
