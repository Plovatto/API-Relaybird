import type { LocalizedMessage } from '../../lib/app-error.js';

export const conversationsMessages = {
  INVALID_TRANSITION: {
    pt: 'A conversa não pode mudar para este estado a partir do estado atual.',
    en: 'The conversation cannot move to this state from its current state.',
  },
} as const satisfies Record<string, LocalizedMessage>;
