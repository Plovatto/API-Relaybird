import type { LocalizedMessage } from '../../lib/app-error.js';

export const organizationsMessages = {
  LIMIT_ORGANIZATIONS: {
    pt: 'Você já atingiu o limite de organizações que pode possuir.',
    en: 'You have reached the limit of organizations you can own.',
  },
} as const satisfies Record<string, LocalizedMessage>;
