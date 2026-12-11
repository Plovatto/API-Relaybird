import { describe, expect, it } from 'vitest';
import { staffEventContracts } from '../../src/sockets/contracts.js';
import {
  ConversationSummarySchema,
  STAFF_ACK_ERROR_CODES,
  STAFF_EVENTS,
  StaffMessageSchema,
} from '../../src/sockets/staff-contracts.js';
import { visitorEventContracts } from '../../src/sockets/visitor-contracts.js';

const id = '0b6f6a52-6a0f-4f0f-9c36-1f6d8b0f7a11';
const otherId = '5d2f3c1e-7f43-4a68-8f4c-3c2a0d6e9b22';
const at = '2026-12-10T10:00:00.000Z';

const summary = {
  id,
  status: 'waiting',
  locale: 'en',
  createdAt: at,
  lastMessageAt: at,
  visitor: { id: otherId, name: null, hasContact: false },
  assignee: null,
  handoffReason: 'visitor_request',
  handoffAt: at,
  assignedAt: null,
  closedAt: null,
  closedBy: null,
  lastMessage: { authorType: 'visitor', preview: 'Hello', createdAt: at },
};

const staffMessage = {
  id,
  conversationId: otherId,
  authorType: 'agent',
  author: { membershipId: otherId, displayName: 'Ana Silva' },
  isInternalNote: true,
  content: 'Call the customer',
  status: 'final',
  outcome: null,
  feedback: null,
  clientId: 'c-1',
  createdAt: at,
  citations: [],
};

const expectedDirections = {
  'conversation:upsert': 'server-to-client',
  'conversation:deleted': 'server-to-client',
  'conversation:open': 'client-to-server',
  'conversation:leave': 'client-to-server',
  'message:new': 'server-to-client',
  'message:delta': 'server-to-client',
  'message:send': 'client-to-server',
  typing: 'both',
  'conversation:seen': 'server-to-client',
  'presence:set': 'client-to-server',
  'presence:update': 'server-to-client',
};

describe('staff socket contracts', () => {
  it('lists every staff event with its direction and keeps the existing ones', () => {
    for (const [event, direction] of Object.entries(expectedDirections)) {
      expect(staffEventContracts[event]).toMatchObject({ direction });
    }
    expect(Object.values(STAFF_EVENTS).sort()).toEqual(Object.keys(expectedDirections).sort());
    expect(Object.keys(staffEventContracts)).toEqual(
      expect.arrayContaining(['org:join', 'document:status', 'member:removed']),
    );
  });

  it('lists typing as both with a client payload', () => {
    const contract = staffEventContracts[STAFF_EVENTS.typing];

    expect(contract?.clientPayload?.safeParse({ conversationId: id, isTyping: true }).success).toBe(
      true,
    );
    expect(
      contract?.payload.safeParse({
        conversationId: id,
        isTyping: true,
        by: 'visitor',
        membershipId: null,
      }).success,
    ).toBe(true);
  });

  it('rejects extra fields on every staff payload', () => {
    expect(ConversationSummarySchema.safeParse(summary).success).toBe(true);
    expect(ConversationSummarySchema.safeParse({ ...summary, extra: 1 }).success).toBe(false);
    expect(StaffMessageSchema.safeParse(staffMessage).success).toBe(true);
    expect(StaffMessageSchema.safeParse({ ...staffMessage, extra: 1 }).success).toBe(false);
    expect(
      staffEventContracts[STAFF_EVENTS.conversationUpsert]?.payload.safeParse({
        ...summary,
        change: 'queued',
      }).success,
    ).toBe(true);
    expect(
      staffEventContracts[STAFF_EVENTS.conversationUpsert]?.payload.safeParse({
        ...summary,
        change: 'queued',
        extra: 1,
      }).success,
    ).toBe(false);
    expect(
      staffEventContracts[STAFF_EVENTS.messageSend]?.payload.safeParse({
        conversationId: id,
        content: 'Hi',
        isInternalNote: false,
        clientId: 'c-1',
        extra: 1,
      }).success,
    ).toBe(false);
  });

  it('RF-HUM-04 ConversationSummary and StaffMessage have no ip, user agent, origin or location field', () => {
    const forbidden = ['ip', 'ipAddress', 'userAgent', 'origin', 'location', 'country', 'city'];
    const keys = [
      ...Object.keys(ConversationSummarySchema.shape),
      ...Object.keys(StaffMessageSchema.shape),
    ];

    expect(keys.filter((key) => forbidden.includes(key))).toEqual([]);
    expect(ConversationSummarySchema.safeParse({ ...summary, ip: '1.1.1.1' }).success).toBe(false);
    expect(StaffMessageSchema.safeParse({ ...staffMessage, userAgent: 'x' }).success).toBe(false);
  });

  it('RF-HUM-03 sends seen to the conversation room with the seen time', () => {
    const payload = staffEventContracts[STAFF_EVENTS.conversationSeen]?.payload;

    expect(payload?.safeParse({ conversationId: id, seenAt: at }).success).toBe(true);
    expect(payload?.safeParse({ conversationId: id }).success).toBe(false);
  });

  it('RF-HUM-07 presence accepts only online and away from the client and adds offline to updates', () => {
    const set = staffEventContracts[STAFF_EVENTS.presenceSet]?.payload;
    const update = staffEventContracts[STAFF_EVENTS.presenceUpdate]?.payload;

    expect(set?.safeParse({ status: 'away' }).success).toBe(true);
    expect(set?.safeParse({ status: 'offline' }).success).toBe(false);
    expect(update?.safeParse({ membershipId: id, status: 'offline' }).success).toBe(true);
  });

  it('keeps the staff ack codes of decision 187', () => {
    expect([...STAFF_ACK_ERROR_CODES]).toEqual([
      'VALIDATION_FAILED',
      'NOT_FOUND',
      'FORBIDDEN',
      'CONVERSATION_CLOSED',
      'RATE_LIMITED',
      'INTERNAL_ERROR',
    ]);
    const ack = staffEventContracts[STAFF_EVENTS.messageSend]?.ack;
    expect(ack?.safeParse({ ok: false, code: 'CONVERSATION_CLOSED' }).success).toBe(true);
    expect(ack?.safeParse({ ok: false, code: 'OTHER' }).success).toBe(false);
    expect(ack?.safeParse({ ok: true, message: staffMessage }).success).toBe(true);
  });

  it('the visitor catalog lists conversation:seen as client-to-server', () => {
    expect(visitorEventContracts['conversation:seen']).toMatchObject({
      direction: 'client-to-server',
    });
    expect(visitorEventContracts['conversation:seen']?.payload.safeParse({}).success).toBe(true);
  });

  it('RN-17 no staff payload schema is accepted by the visitor contract of the same event name', () => {
    expect(visitorEventContracts['message:new']?.payload.safeParse(staffMessage).success).toBe(
      false,
    );
    expect(
      visitorEventContracts['message:delta']?.payload.safeParse({
        conversationId: id,
        messageId: otherId,
        text: 'a',
      }).success,
    ).toBe(false);
    expect(
      visitorEventContracts.typing?.payload.safeParse({
        conversationId: id,
        isTyping: true,
        by: 'visitor',
        membershipId: null,
      }).success,
    ).toBe(false);
  });
});
