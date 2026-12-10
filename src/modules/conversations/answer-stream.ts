import { NO_ANSWER_TOKEN } from '../assistant/prompt-text.js';

type GateState = 'holding' | 'open' | 'muted';

export const createDeltaGate = (emit: (text: string) => void) => {
  let held = '';
  let state: GateState = 'holding';
  const marker = NO_ANSWER_TOKEN.toLowerCase();

  const push = (part: string): void => {
    if (state === 'open') {
      emit(part);
      return;
    }
    if (state === 'muted') return;
    held += part;
    const candidate = held.trimStart().toLowerCase();
    if (candidate.startsWith(marker)) {
      state = 'muted';
      held = '';
      return;
    }
    if (marker.startsWith(candidate)) return;
    state = 'open';
    emit(held);
    held = '';
  };

  return { push };
};
