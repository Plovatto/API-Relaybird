import type { LocalizedMessage } from '../../lib/app-error.js';

export const webhooksMessages = {
  URL_BLOCKED: {
    pt: 'Este endereço não pode receber webhooks. Use uma URL https pública na porta 443, sem credenciais nem fragmento.',
    en: 'This address cannot receive webhooks. Use a public https URL on port 443, without credentials or a fragment.',
  },
} as const satisfies Record<string, LocalizedMessage>;
