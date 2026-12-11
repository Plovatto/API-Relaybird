import { LOCALES } from '../../database/schema/users.js';
import { PageQuerySchema } from '../../lib/pagination.js';
import { z } from '../../lib/zod.js';
import { ConversationSummarySchema, StaffMessageSchema } from '../../sockets/staff-contracts.js';

export const StaffConversationParamsSchema = z.object({ orgId: z.uuid(), id: z.uuid() });

export const StaffConversationMessagesQuerySchema = PageQuerySchema;

export const StaffConversationDetailSchema = z
  .strictObject({
    ...ConversationSummarySchema.shape,
    visitor: ConversationSummarySchema.shape.visitor.extend({
      email: z.string().nullable(),
      consentAt: z.iso.datetime().nullable(),
      locale: z.enum(LOCALES),
      firstSeenAt: z.iso.datetime(),
    }),
    pageUrl: z.string().nullable(),
    visitorSeenAt: z.iso.datetime().nullable(),
  })
  .openapi('ConversationDetail');

export const StaffConversationMessagesResponseSchema = z.strictObject({
  messages: z.array(StaffMessageSchema),
  olderCursor: z.string().nullable(),
});

export const StaffConversationDetailResponseSchema = z.strictObject({
  conversation: StaffConversationDetailSchema,
  messages: z.array(StaffMessageSchema),
  olderCursor: z.string().nullable(),
});
