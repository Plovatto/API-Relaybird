import { NO_ANSWER_TOKEN } from '../assistant/prompt-text.js';

export const createDeltaGate = (emit: (text: string) => void) => {
  let held = '';
  let open = false;
  const marker = NO_ANSWER_TOKEN.toLowerCase();

  const push = (part: string): void => {
    if (open) {
      emit(part);
      return;
    }
    held += part;
    const candidate = held.trimStart().toLowerCase();
    if (marker.startsWith(candidate)) return;
    open = true;
    emit(held);
    held = '';
  };

  return { push };
};
