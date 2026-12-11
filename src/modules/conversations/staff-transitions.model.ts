import { z } from '../../lib/zod.js';
import { ConversationSummarySchema } from '../../sockets/staff-contracts.js';

export const StaffTransitionResponseSchema = z.strictObject({
  conversation: ConversationSummarySchema,
});
