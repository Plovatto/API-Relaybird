import type { LocalizedMessage } from '../../lib/app-error.js';

export const conversationsMessages = {
  INVALID_TRANSITION: {
    pt: 'A conversa não pode mudar para este estado a partir do estado atual.',
    en: 'The conversation cannot move to this state from its current state.',
  },
  CONVERSATION_CLOSED: {
    pt: 'Esta conversa já foi encerrada.',
    en: 'This conversation is already closed.',
  },
  CONVERSATION_NOT_CLOSED: {
    pt: 'Encerre a conversa antes de excluí-la.',
    en: 'Close the conversation before deleting it.',
  },
  CONVERSATION_ALREADY_ASSIGNED: {
    pt: 'Outro atendente já assumiu esta conversa.',
    en: 'Another agent already claimed this conversation.',
  },
  LIMIT_ASSIGNED: {
    pt: 'Você já atingiu o limite de conversas em atendimento.',
    en: 'You have reached the limit of conversations you can handle at once.',
  },
} as const satisfies Record<string, LocalizedMessage>;
