import { z } from '../../lib/zod.js';
import { MessageSendPayloadSchema, StaffMessageSchema } from '../../sockets/staff-contracts.js';

export const StaffMessageBodySchema = z.strictObject({
  content: MessageSendPayloadSchema.shape.content,
  isInternalNote: MessageSendPayloadSchema.shape.isInternalNote.default(false),
  clientId: MessageSendPayloadSchema.shape.clientId,
});

export const StaffMessageResponseSchema = z.strictObject({ message: StaffMessageSchema });
