import { STAFF_MESSAGE_RATE_LIMIT, type PresenceStatus } from '../config/conversations.js';
import type { Role } from '../database/schema/index.js';
import type { Clock } from '../lib/clock.js';
import { createKeyedEventLimiter, type KeyedEventLimiter } from './event-limiter.js';
import type { StaffAck, StaffMessageSendAck, StaffMessageSendPayload } from './staff-contracts.js';

export interface StaffSocketMember {
  socketId: string;
  userId: string;
  sessionId: string;
  isDemo: boolean;
  membershipId: string;
  organizationId: string;
  role: Role;
}

export interface StaffMessageInput {
  member: StaffSocketMember;
  message: StaffMessageSendPayload;
}

export interface StaffTypingInput {
  member: StaffSocketMember;
  conversationId: string;
  isTyping: boolean;
}

export interface StaffPresenceInput {
  member: StaffSocketMember;
  status: PresenceStatus;
}

export interface StaffSocketHandlers {
  handleMessage(input: StaffMessageInput): Promise<StaffMessageSendAck>;
  handleTyping(input: StaffTypingInput): void;
  handlePresence(input: StaffPresenceInput): Promise<StaffAck>;
  onMembershipJoined(member: StaffSocketMember): void;
  onSocketClosed(member: StaffSocketMember): void;
}

export type FindConversationOrganization = (
  organizationId: string,
  conversationId: string,
) => Promise<string | undefined>;

export interface StaffSocketPort extends StaffSocketHandlers {
  messageLimiter: KeyedEventLimiter;
  bind(target: Partial<StaffSocketHandlers>): void;
}

const notFound = (): Promise<{ ok: false; code: 'NOT_FOUND' }> =>
  Promise.resolve({ ok: false, code: 'NOT_FOUND' });

export const createStaffSocketPort = (clock: Clock): StaffSocketPort => {
  const defaults: StaffSocketHandlers = {
    handleMessage: notFound,
    handleTyping: () => undefined,
    handlePresence: notFound,
    onMembershipJoined: () => undefined,
    onSocketClosed: () => undefined,
  };
  let target: StaffSocketHandlers = defaults;
  return {
    messageLimiter: createKeyedEventLimiter(STAFF_MESSAGE_RATE_LIMIT, clock),
    handleMessage: (input) => target.handleMessage(input),
    handleTyping: (input) => {
      target.handleTyping(input);
    },
    handlePresence: (input) => target.handlePresence(input),
    onMembershipJoined: (member) => {
      target.onMembershipJoined(member);
    },
    onSocketClosed: (member) => {
      target.onSocketClosed(member);
    },
    bind: (next) => {
      target = { ...target, ...next };
    },
  };
};
