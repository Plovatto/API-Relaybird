import type { LocalizedMessage } from './app-error.js';

export const messages = {
  INTERNAL_ERROR: {
    pt: 'Ocorreu um erro interno. Tente novamente mais tarde.',
    en: 'An internal error occurred. Please try again later.',
  },
  NOT_FOUND: {
    pt: 'Recurso não encontrado.',
    en: 'Resource not found.',
  },
  ORIGIN_NOT_ALLOWED: {
    pt: 'Origem da requisição não permitida.',
    en: 'Request origin is not allowed.',
  },
  PAYLOAD_TOO_LARGE: {
    pt: 'O corpo da requisição excede o tamanho máximo permitido.',
    en: 'The request body exceeds the maximum allowed size.',
  },
  VALIDATION_FAILED: {
    pt: 'Os dados enviados são inválidos.',
    en: 'The submitted data is invalid.',
  },
} as const satisfies Record<string, LocalizedMessage>;
