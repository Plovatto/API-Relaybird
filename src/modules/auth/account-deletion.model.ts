import { z } from '../../lib/zod.js';
import { PASSWORD_MAX_LENGTH } from './auth.model.js';

export const DeleteAccountBodySchema = z.object({
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
});

export type DeleteAccountBody = z.infer<typeof DeleteAccountBodySchema>;
