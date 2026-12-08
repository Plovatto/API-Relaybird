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
  INVITE_INVALID: {
    pt: 'Este convite não é válido.',
    en: 'This invite is not valid.',
  },
  ALREADY_MEMBER: {
    pt: 'Você já faz parte desta organização.',
    en: 'You are already a member of this organization.',
  },
  LIMIT_ORGANIZATIONS: {
    pt: 'Você já atingiu o limite de 10 organizações das quais pode fazer parte.',
    en: 'You have reached the limit of 10 organizations you can belong to.',
  },
} as const satisfies Record<string, LocalizedMessage>;
