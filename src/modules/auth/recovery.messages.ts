import type { LocalizedMessage } from '../../lib/app-error.js';

export const recoveryMessages = {
  INVALID_RECOVERY_CODE: {
    pt: 'E-mail ou código de recuperação inválido.',
    en: 'Invalid email or recovery code.',
  },
} as const satisfies Record<string, LocalizedMessage>;
