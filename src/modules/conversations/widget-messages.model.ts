import { CONVERSATION_STATUSES } from '../../database/schema/conversations.js';
import { z } from '../../lib/zod.js';
import {
  VisitorMessageSchema,
  VisitorMessageSendPayloadSchema,
} from '../../sockets/visitor-contracts.js';

export const SendWidgetMessageBodySchema = VisitorMessageSendPayloadSchema;

export const SendWidgetMessageResponseSchema = z.object({
  message: VisitorMessageSchema,
  answer: VisitorMessageSchema.nullable(),
  status: z.enum(CONVERSATION_STATUSES),
});

export const WidgetConversationResponseSchema = z.object({
  conversation: z
    .object({
      id: z.uuid(),
      status: z.enum(CONVERSATION_STATUSES),
      messages: z.array(VisitorMessageSchema),
    })
    .nullable(),
});

export type SendWidgetMessageBody = z.infer<typeof SendWidgetMessageBodySchema>;
export type SendWidgetMessageResponse = z.infer<typeof SendWidgetMessageResponseSchema>;
export type WidgetConversationResponse = z.infer<typeof WidgetConversationResponseSchema>;
