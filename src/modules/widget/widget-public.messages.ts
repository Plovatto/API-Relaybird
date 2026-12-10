import type { LocalizedMessage } from '../../lib/app-error.js';

export const widgetPublicMessages = {
  WIDGET_DISABLED: {
    pt: 'O widget de chat não está disponível.',
    en: 'The chat widget is not available.',
  },
  VISITOR_SESSION_INVALID: {
    pt: 'A sessão do visitante não é válida. Inicie uma nova conversa.',
    en: 'The visitor session is not valid. Start a new conversation.',
  },
  CONSENT_REQUIRED: {
    pt: 'Marque a caixa de consentimento para enviar o seu contato.',
    en: 'Tick the consent box to send your contact details.',
  },
  CONVERSATION_CLOSED: {
    pt: 'Esta conversa já foi encerrada.',
    en: 'This conversation is already closed.',
  },
} as const satisfies Record<string, LocalizedMessage>;
