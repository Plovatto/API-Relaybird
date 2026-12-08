import type { LocalizedMessage } from '../../lib/app-error.js';

export const membersMessages = {
  OWNER_REQUIRED: {
    pt: 'O proprietário não pode ser alterado, removido nem sair da organização. Transfira a propriedade antes.',
    en: 'The owner cannot be changed, removed or leave the organization. Transfer ownership first.',
  },
} as const satisfies Record<string, LocalizedMessage>;
