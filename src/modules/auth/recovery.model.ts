import { z } from '../../lib/zod.js';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, UserSchema } from './auth.model.js';

export const RECOVERY_CODE_INPUT_MAX_LENGTH = 64;

export const RecoverBodySchema = z.object({
  email: z.string().trim().toLowerCase().min(1).max(254),
  code: z.string().min(1).max(RECOVERY_CODE_INPUT_MAX_LENGTH),
  newPassword: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH),
});

export const RecoverResponseSchema = z.object({
  user: UserSchema,
  remainingCodes: z.number().int().min(0),
});

export const RegenerateRecoveryCodesBodySchema = z.object({
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
});

export const RegenerateRecoveryCodesResponseSchema = z.object({
  recoveryCodes: z.array(z.string()),
});

export type RecoverBody = z.infer<typeof RecoverBodySchema>;
export type RecoverResponse = z.infer<typeof RecoverResponseSchema>;
export type RegenerateRecoveryCodesBody = z.infer<typeof RegenerateRecoveryCodesBodySchema>;
export type RegenerateRecoveryCodesResponse = z.infer<typeof RegenerateRecoveryCodesResponseSchema>;
