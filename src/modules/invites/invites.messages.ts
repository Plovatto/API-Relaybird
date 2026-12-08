import type { LocalizedMessage } from '../../lib/app-error.js';

export const invitesMessages = {
  LIMIT_INVITES: {
    pt: 'A organização já tem o máximo de 20 convites pendentes.',
    en: 'The organization already has the maximum of 20 pending invites.',
  },
  PLAN_LIMIT_REACHED: {
    pt: 'O limite de membros do plano foi atingido. Revogue um convite ou mude de plano.',
    en: 'The plan member limit has been reached. Revoke an invite or change plan.',
  },
} as const satisfies Record<string, LocalizedMessage>;
