import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z } from '../../lib/zod.js';
import { VISITOR_KEY_HEADER } from '../widget/visitor-auth.js';
import {
  SendWidgetMessageBodySchema,
  SendWidgetMessageResponseSchema,
  WidgetConversationResponseSchema,
  WidgetCloseResponseSchema,
  WidgetContactBodySchema,
  WidgetContactResponseSchema,
  WidgetFeedbackBodySchema,
  WidgetFeedbackResponseSchema,
  WidgetHandoffBodySchema,
  WidgetHandoffResponseSchema,
} from './widget-messages.model.js';

const KeyHeaderSchema = z.object({
  [VISITOR_KEY_HEADER]: z
    .string()
    .openapi({ description: 'The current public key of the organization.' }),
});

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } },
});

const sessionErrors = {
  401: errorResponse('VISITOR_SESSION_INVALID: missing, malformed, unknown or expired token.'),
  404: errorResponse('WIDGET_DISABLED: the public key was rotated or the organization deleted.'),
};

const writeErrors = {
  ...sessionErrors,
  403: errorResponse('ORIGIN_NOT_ALLOWED: the Origin header is not the web application.'),
};

const actionErrors = {
  ...writeErrors,
  429: errorResponse(
    'RATE_LIMITED: more than 20 visitor actions (feedback, handoff, contact and close together) per minute per visitor. details.retryAfterSeconds and Retry-After say when to retry.',
  ),
};

export const registerWidgetMessagesOpenApi = (registry: OpenAPIRegistry): void => {
  const body = registry.register('SendWidgetMessageBody', SendWidgetMessageBodySchema);
  const response = registry.register('SendWidgetMessageResponse', SendWidgetMessageResponseSchema);
  const conversationResponse = registry.register(
    'WidgetConversationResponse',
    WidgetConversationResponseSchema,
  );
  const feedbackBody = registry.register('WidgetFeedbackBody', WidgetFeedbackBodySchema);
  const feedbackResponse = registry.register(
    'WidgetFeedbackResponse',
    WidgetFeedbackResponseSchema,
  );

  const handoffBody = registry.register('WidgetHandoffBody', WidgetHandoffBodySchema);
  const handoffResponse = registry.register('WidgetHandoffResponse', WidgetHandoffResponseSchema);

  const contactBody = registry.register('WidgetContactBody', WidgetContactBodySchema);
  const contactResponse = registry.register('WidgetContactResponse', WidgetContactResponseSchema);

  const closeResponse = registry.register('WidgetCloseResponse', WidgetCloseResponseSchema);

  registry.registerPath({
    method: 'get',
    path: '/api/widget/conversation',
    summary: 'Read the open conversation of the visitor',
    description:
      'The conversation that is not closed with its messages in order, at most the latest 200. Internal notes are never included and agent authors show only their first name. conversation is null when the visitor has no open conversation. Answered with Cache-Control: no-store.',
    tags: ['widget'],
    security: [{ VisitorToken: [] }],
    request: { headers: KeyHeaderSchema },
    responses: {
      200: {
        description: 'The open conversation with its visitor-safe messages, or null.',
        content: { 'application/json': { schema: conversationResponse } },
      },
      ...sessionErrors,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/widget/messages',
    summary: 'Send a visitor message and receive the answer',
    description:
      'Alternative to the visitor socket. The same clientId sent twice returns the stored message with answer null and does nothing else. A closed conversation never receives messages: the next message opens a new one.',
    tags: ['widget'],
    security: [{ VisitorToken: [] }],
    request: {
      headers: KeyHeaderSchema,
      body: { content: { 'application/json': { schema: body } } },
    },
    responses: {
      200: {
        description:
          'The stored visitor message and the final validated AI message, or null when the conversation is waiting for a person, a person was requested or the message was a repeat. The visitor room also receives message:new, message:delta, message:done, typing and conversation:status.',
        content: { 'application/json': { schema: response } },
      },
      400: errorResponse('VALIDATION_FAILED: empty message, over 1,000 characters or bad shape.'),
      ...writeErrors,
      429: errorResponse(
        'RATE_LIMITED: more than 10 messages per minute or 100 per day per visitor (20 per day in the demo organization), or more than 60 per hour per IP and organization. details.retryAfterSeconds and Retry-After say when to retry.',
      ),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/widget/feedback',
    summary: 'Rate an AI answer',
    description:
      'Saves helpful or not_helpful on an AI answer of the visitor, replaces an earlier value and clears it with null. Allowed on closed conversations.',
    tags: ['widget'],
    security: [{ VisitorToken: [] }],
    request: {
      headers: KeyHeaderSchema,
      body: { content: { 'application/json': { schema: feedbackBody } } },
    },
    responses: {
      200: {
        description: 'The message and its feedback after the change.',
        content: { 'application/json': { schema: feedbackResponse } },
      },
      400: errorResponse('VALIDATION_FAILED: messageId is not a uuid or value is not valid.'),
      ...actionErrors,
      404: errorResponse(
        'NOT_FOUND: the message is not an answered or cached AI answer of a conversation of this visitor. WIDGET_DISABLED: the public key was rotated or the organization deleted.',
      ),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/widget/handoff',
    summary: 'Ask for a person',
    description:
      'Moves the open conversation from the assistant to waiting, stores the handoff_requested system message and sends message:new and conversation:status to the visitor. agentsOnline is true when at least one member of the organization is online; away members do not count. The body is optional; reason is visitor_request unless the widget accepted the offer made after two fallbacks (two_fallbacks).',
    tags: ['widget'],
    security: [{ VisitorToken: [] }],
    request: {
      headers: KeyHeaderSchema,
      body: { required: false, content: { 'application/json': { schema: handoffBody } } },
    },
    responses: {
      200: {
        description: 'The conversation is waiting for a person.',
        content: { 'application/json': { schema: handoffResponse } },
      },
      400: errorResponse(
        'INVALID_TRANSITION: the assistant does not own the conversation (already waiting or assigned) or the handoff is disabled in the assistant settings. VALIDATION_FAILED: unknown reason.',
      ),
      ...actionErrors,
      409: errorResponse('CONVERSATION_CLOSED: the visitor has no open conversation.'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/widget/contact',
    summary: 'Leave a contact while waiting for a person',
    description:
      'Saves the name, the email and the consent time on the visitor, only when consent is true (RN-27). Without consent nothing is stored. Needs a conversation in waiting.',
    tags: ['widget'],
    security: [{ VisitorToken: [] }],
    request: {
      headers: KeyHeaderSchema,
      body: { content: { 'application/json': { schema: contactBody } } },
    },
    responses: {
      200: {
        description: 'The contact was saved.',
        content: { 'application/json': { schema: contactResponse } },
      },
      400: errorResponse(
        'CONSENT_REQUIRED: consent is not true. INVALID_TRANSITION: the conversation is not waiting. VALIDATION_FAILED: name empty or over 80 characters, or an email that is not valid or is over 254 characters.',
      ),
      ...actionErrors,
      409: errorResponse('CONVERSATION_CLOSED: the visitor has no open conversation.'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/widget/close',
    summary: 'End the conversation',
    description:
      'Closes the open conversation of the visitor (closed by the visitor), stores the closed_by_visitor system message and sends message:new and conversation:status to the visitor. The next message of the visitor opens a new conversation.',
    tags: ['widget'],
    security: [{ VisitorToken: [] }],
    request: { headers: KeyHeaderSchema },
    responses: {
      200: {
        description: 'The conversation is closed.',
        content: { 'application/json': { schema: closeResponse } },
      },
      ...actionErrors,
      409: errorResponse('CONVERSATION_CLOSED: the visitor has no open conversation.'),
    },
  });
};
