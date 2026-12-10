import type { MessageOutcome } from '../../database/schema/index.js';

const FALLBACK_OUTCOMES: readonly MessageOutcome[] = ['no_match', 'fallback'];

export const RATEABLE_OUTCOMES: readonly MessageOutcome[] = ['answered', 'cached'];

export const isFallback = (outcome: MessageOutcome | null): boolean =>
  outcome !== null && FALLBACK_OUTCOMES.includes(outcome);

export const isRateable = (outcome: MessageOutcome | null): boolean =>
  outcome !== null && RATEABLE_OUTCOMES.includes(outcome);
