import { v7 as uuidv7 } from 'uuid';
import { describe, expect, it } from 'vitest';
import { VISITOR_LIMITS } from '../../src/config/widget.js';
import {
  VISITOR_EVENTS,
  VisitorConversationStatusPayloadSchema,
  VisitorHandshakeAuthSchema,
  VisitorMessageSchema,
  VisitorMessageSendAckSchema,
  VisitorMessageSendPayloadSchema,
  visitorServerPayloadSchema,
} from '../../src/sockets/visitor-contracts.js';

const visitorMessage = (overrides: Record<string, unknown> = {}) => ({
  id: uuidv7(),
  conversationId: uuidv7(),
  authorType: 'ai',
  authorName: null,
  content: 'Delivery takes three business days.',
  status: 'final',
  citations: [
    { ordinal: 1, documentTitle: 'Delivery policy', snippet: 'Three days', sourceUrl: null },
  ],
  offerHandoff: false,
  canRate: true,
  feedback: null,
  createdAt: '2026-06-01T10:00:00.000Z',
  ...overrides,
});

describe('visitor message contract', () => {
  it('RN-17 accepts the visitor-safe message and nothing else', () => {
    expect(VisitorMessageSchema.safeParse(visitorMessage()).success).toBe(true);
    for (const extra of [
      { isInternalNote: false },
      { authorMembershipId: uuidv7() },
      { outcome: 'answered' },
      { tokensIn: 10 },
    ]) {
      expect(VisitorMessageSchema.safeParse(visitorMessage(extra)).success).toBe(false);
    }
  });

  it('RN-17 citations expose only ordinal, title, snippet and source URL', () => {
    const leaking = visitorMessage({
      citations: [
        { ordinal: 1, documentTitle: 'Policy', snippet: 'Text', sourceUrl: null, score: 0.9 },
      ],
    });
    const withDocument = visitorMessage({
      citations: [
        {
          ordinal: 1,
          documentTitle: 'Policy',
          snippet: 'Text',
          sourceUrl: null,
          documentId: uuidv7(),
        },
      ],
    });

    expect(VisitorMessageSchema.safeParse(leaking).success).toBe(false);
    expect(VisitorMessageSchema.safeParse(withDocument).success).toBe(false);
  });

  it('RF-AI-10 the message carries the rating as helpful, not_helpful or null', () => {
    for (const feedback of ['helpful', 'not_helpful', null]) {
      expect(VisitorMessageSchema.safeParse(visitorMessage({ feedback })).success).toBe(true);
    }
    expect(VisitorMessageSchema.safeParse(visitorMessage({ feedback: 'great' })).success).toBe(
      false,
    );
  });

  it('RF-HUM-03 agent authors carry a single first name', () => {
    expect(VisitorMessageSchema.safeParse(visitorMessage({ authorName: 'Ana' })).success).toBe(
      true,
    );
    expect(
      VisitorMessageSchema.safeParse(visitorMessage({ authorName: 'Ana Souza' })).success,
    ).toBe(false);
    for (const authorName of ['ana@example.com', 'ana@example.com extra', 'Ana1', 'a'.repeat(41)]) {
      expect(VisitorMessageSchema.safeParse(visitorMessage({ authorName })).success).toBe(false);
    }
    expect(
      VisitorMessageSchema.safeParse(visitorMessage({ authorName: "Jean-Luc's" })).success,
    ).toBe(true);
    expect(
      VisitorConversationStatusPayloadSchema.safeParse({
        status: 'assigned',
        agentName: 'ana@example.com',
      }).success,
    ).toBe(false);
    expect(
      VisitorConversationStatusPayloadSchema.safeParse({ status: 'assigned', agentName: 'Ana S.' })
        .success,
    ).toBe(false);
  });

  it('RN-26 message:send trims the content and enforces the size and URL rules', () => {
    const parse = (overrides: Record<string, unknown>) =>
      VisitorMessageSendPayloadSchema.safeParse({ content: 'Hi', clientId: 'c-1', ...overrides });

    expect(parse({ content: '  Hi  ' })).toMatchObject({ success: true, data: { content: 'Hi' } });
    expect(parse({ content: '   ' }).success).toBe(false);
    expect(parse({ content: 'x'.repeat(VISITOR_LIMITS.messageMaxLength) }).success).toBe(true);
    expect(parse({ content: 'x'.repeat(VISITOR_LIMITS.messageMaxLength + 1) }).success).toBe(false);
    expect(parse({ clientId: undefined }).success).toBe(false);
    expect(parse({ pageUrl: 'https://shop.example/cart' }).success).toBe(true);
    expect(parse({ pageUrl: 'javascript:alert(1)' }).success).toBe(false);
    expect(parse({ pageUrl: 'ftp://shop.example/cart' }).success).toBe(false);
  });

  it('the ack is either the stored message or an error code', () => {
    expect(
      VisitorMessageSendAckSchema.safeParse({ ok: true, message: visitorMessage() }).success,
    ).toBe(true);
    expect(
      VisitorMessageSendAckSchema.safeParse({
        ok: false,
        code: 'RATE_LIMITED',
        retryAfterSeconds: 30,
      }).success,
    ).toBe(true);
    expect(VisitorMessageSendAckSchema.safeParse({ ok: false, code: 'SQL_ERROR' }).success).toBe(
      false,
    );
    expect(VisitorMessageSendAckSchema.safeParse({ ok: true }).success).toBe(false);
  });

  it('the handshake auth tolerates the recovery fields socket.io adds', () => {
    expect(
      VisitorHandshakeAuthSchema.safeParse({
        token: 'vt_x',
        publicKey: 'pk_live_x',
        pid: 'abc',
        offset: 'def',
      }).success,
    ).toBe(true);
    expect(VisitorHandshakeAuthSchema.safeParse({ token: 42 }).success).toBe(false);
  });
});

describe('visitor server payload lookup', () => {
  it('only events the server sends can be published to a visitor', () => {
    expect(visitorServerPayloadSchema(VISITOR_EVENTS.messageNew)).toBeDefined();
    expect(visitorServerPayloadSchema(VISITOR_EVENTS.messageDelta)).toBeDefined();
    expect(visitorServerPayloadSchema(VISITOR_EVENTS.messageDone)).toBeDefined();
    expect(visitorServerPayloadSchema(VISITOR_EVENTS.typing)).toBeDefined();
    expect(visitorServerPayloadSchema(VISITOR_EVENTS.conversationStatus)).toBeDefined();
    expect(visitorServerPayloadSchema(VISITOR_EVENTS.messageSend)).toBeUndefined();
    expect(visitorServerPayloadSchema('document:status')).toBeUndefined();
    expect(visitorServerPayloadSchema('toString')).toBeUndefined();
  });
});
