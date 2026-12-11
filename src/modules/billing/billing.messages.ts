import type { LocalizedMessage } from '../../lib/app-error.js';

export const billingMessages = {
  BILLING_UNAVAILABLE: {
    pt: 'O faturamento não está disponível no momento. Tente novamente mais tarde.',
    en: 'Billing is not available right now. Please try again later.',
  },
} as const satisfies Record<string, LocalizedMessage>;
