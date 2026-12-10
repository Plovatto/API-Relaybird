import { VISITOR_LIMITS } from '../../config/widget.js';
import { CONVERSATION_STATUSES } from '../../database/schema/conversations.js';
import { MESSAGE_FEEDBACK_VALUES } from '../../database/schema/messages.js';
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

export const WidgetFeedbackBodySchema = z.object({
  messageId: z.uuid(),
  value: z.enum(MESSAGE_FEEDBACK_VALUES).nullable(),
});

export const WidgetFeedbackResponseSchema = WidgetFeedbackBodySchema;

export const WIDGET_HANDOFF_REASONS = ['visitor_request', 'two_fallbacks'] as const;

export const WidgetHandoffBodySchema = z.object({
  reason: z.enum(WIDGET_HANDOFF_REASONS).default('visitor_request'),
});

export const WidgetHandoffResponseSchema = z.object({
  status: z.literal('waiting'),
  agentsOnline: z.boolean(),
});

export const WidgetContactBodySchema = z.object({
  name: z.string().trim().min(1).max(VISITOR_LIMITS.contactNameMaxLength),
  email: z.string().trim().toLowerCase().check(z.email()).max(VISITOR_LIMITS.contactEmailMaxLength),
  consent: z.boolean().default(false),
});

export const WidgetContactResponseSchema = z.object({ saved: z.literal(true) });

export const WidgetCloseResponseSchema = z.object({ status: z.literal('closed') });

export type SendWidgetMessageBody = z.infer<typeof SendWidgetMessageBodySchema>;
export type SendWidgetMessageResponse = z.infer<typeof SendWidgetMessageResponseSchema>;
export type WidgetConversationResponse = z.infer<typeof WidgetConversationResponseSchema>;
export type WidgetCloseResponse = z.infer<typeof WidgetCloseResponseSchema>;
export type WidgetContactBody = z.infer<typeof WidgetContactBodySchema>;
export type WidgetContactResponse = z.infer<typeof WidgetContactResponseSchema>;
export type WidgetHandoffBody = z.infer<typeof WidgetHandoffBodySchema>;
export type WidgetHandoffResponse = z.infer<typeof WidgetHandoffResponseSchema>;
export type WidgetFeedbackBody = z.infer<typeof WidgetFeedbackBodySchema>;
export type WidgetFeedbackResponse = z.infer<typeof WidgetFeedbackResponseSchema>;
