import { describe, expect, it } from 'vitest';
import {
  CONVERSATION_STATUSES,
  type ConversationStatus,
} from '../../../src/database/schema/index.js';
import { AppError } from '../../../src/lib/app-error.js';
import {
  assertTransition,
  canTransition,
} from '../../../src/modules/conversations/conversation.state.js';

type Pair = readonly [ConversationStatus, ConversationStatus];

const ACCEPTED: readonly Pair[] = [
  ['ai', 'waiting'],
  ['ai', 'closed'],
  ['waiting', 'assigned'],
  ['waiting', 'closed'],
  ['assigned', 'waiting'],
  ['assigned', 'ai'],
  ['assigned', 'closed'],
];

const isAccepted = ([from, to]: Pair): boolean =>
  ACCEPTED.some(([acceptedFrom, acceptedTo]) => acceptedFrom === from && acceptedTo === to);

const REFUSED: readonly Pair[] = CONVERSATION_STATUSES.flatMap((from) =>
  CONVERSATION_STATUSES.map((to): Pair => [from, to]),
).filter((pair) => !isAccepted(pair));

const thrownBy = (action: () => void): unknown => {
  try {
    action();
  } catch (error) {
    return error;
  }
  return undefined;
};

describe('conversation state table', () => {
  it.each(ACCEPTED)('RN-14 the transition %s to %s is accepted', (from, to) => {
    expect(canTransition(from, to, { handoffEnabled: true })).toBe(true);
    expect(() => {
      assertTransition(from, to, { handoffEnabled: true });
    }).not.toThrow();
  });

  it.each(REFUSED)('RN-14 the transition %s to %s answers INVALID_TRANSITION', (from, to) => {
    expect(canTransition(from, to, { handoffEnabled: true })).toBe(false);

    const error = thrownBy(() => {
      assertTransition(from, to, { handoffEnabled: true });
    });

    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ status: 400, code: 'INVALID_TRANSITION' });
  });

  it('RF-AI-09 ai to waiting is refused when handoff is disabled', () => {
    expect(canTransition('ai', 'waiting', { handoffEnabled: false })).toBe(false);
    const error = thrownBy(() => {
      assertTransition('ai', 'waiting', { handoffEnabled: false });
    });

    expect(error).toMatchObject({ status: 400, code: 'INVALID_TRANSITION' });
  });

  it.each(ACCEPTED.filter(([from, to]) => !(from === 'ai' && to === 'waiting')))(
    'RF-AI-09 the transition %s to %s ignores the handoff switch',
    (from, to) => {
      expect(canTransition(from, to, { handoffEnabled: false })).toBe(true);
    },
  );

  it.each(CONVERSATION_STATUSES)('RN-16 a closed conversation never moves to %s', (to) => {
    expect(canTransition('closed', to, { handoffEnabled: true })).toBe(false);
  });
});
