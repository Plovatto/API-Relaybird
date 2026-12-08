import { z } from '../../lib/zod.js';
import { PASSWORD_MAX_LENGTH } from '../auth/auth.model.js';

export const DeleteOrganizationBodySchema = z.object({
  name: z.string().min(1),
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
});

export type DeleteOrganizationBody = z.infer<typeof DeleteOrganizationBodySchema>;
