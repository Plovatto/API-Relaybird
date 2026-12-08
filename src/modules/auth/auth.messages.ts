import type { LocalizedMessage } from '../../lib/app-error.js';

export const authMessages = {
  ACCOUNT_LOCKED: {
    pt: 'Muitas tentativas incorretas. Tente novamente mais tarde.',
    en: 'Too many failed attempts. Please try again later.',
  },
  EMAIL_TAKEN: {
    pt: 'Já existe uma conta com este e-mail.',
    en: 'An account with this email already exists.',
  },
  INVALID_CREDENTIALS: {
    pt: 'E-mail ou senha incorretos.',
    en: 'Incorrect email or password.',
  },
  PASSWORD_TOO_COMMON: {
    pt: 'Esta senha é muito comum. Escolha outra.',
    en: 'This password is too common. Choose another one.',
  },
} as const satisfies Record<string, LocalizedMessage>;
