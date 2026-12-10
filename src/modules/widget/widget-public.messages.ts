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
} as const satisfies Record<string, LocalizedMessage>;
