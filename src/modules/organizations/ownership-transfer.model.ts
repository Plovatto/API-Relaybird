import { z } from '../../lib/zod.js';
import { PASSWORD_MAX_LENGTH } from '../auth/auth.model.js';

export const TransferOwnershipBodySchema = z.object({
  memberId: z.uuid(),
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
});

export type TransferOwnershipBody = z.infer<typeof TransferOwnershipBodySchema>;
