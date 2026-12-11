import type { LocalizedMessage } from './app-error.js';

export const messages = {
  AI_UNAVAILABLE: {
    pt: 'O recurso de IA não está disponível no momento.',
    en: 'The AI feature is not available right now.',
  },
  DEMO_READ_ONLY: {
    pt: 'A conta de demonstração é somente leitura para esta ação.',
    en: 'The demo account is read-only for this action.',
  },
  DOCUMENT_TOO_LARGE: {
    pt: 'O arquivo excede o tamanho máximo permitido para o tipo.',
    en: 'The file exceeds the maximum size allowed for its type.',
  },
  FILE_TYPE_NOT_ALLOWED: {
    pt: 'Tipo de arquivo não permitido. Envie PDF, DOCX, TXT ou MD.',
    en: 'File type not allowed. Upload a PDF, DOCX, TXT or MD file.',
  },
  FORBIDDEN: {
    pt: 'Você não tem permissão para fazer isso.',
    en: 'You do not have permission to do this.',
  },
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
  OWNER_REQUIRED: {
    pt: 'Transfira a propriedade ou exclua a organização antes de excluir a conta.',
    en: 'Transfer ownership or delete the organization before deleting the account.',
  },
  PAYLOAD_TOO_LARGE: {
    pt: 'O corpo da requisição excede o tamanho máximo permitido.',
    en: 'The request body exceeds the maximum allowed size.',
  },
  PLAN_LIMIT_REACHED: {
    pt: 'O limite do seu plano foi atingido. Libere espaço ou mude de plano.',
    en: 'Your plan limit has been reached. Free up room or change plan.',
  },
  RATE_LIMITED: {
    pt: 'Muitas requisições. Tente novamente em instantes.',
    en: 'Too many requests. Please try again shortly.',
  },
  UNAUTHENTICATED: {
    pt: 'Você precisa entrar para continuar.',
    en: 'You need to sign in to continue.',
  },
  VALIDATION_FAILED: {
    pt: 'Os dados enviados são inválidos.',
    en: 'The submitted data is invalid.',
  },
} as const satisfies Record<string, LocalizedMessage>;
