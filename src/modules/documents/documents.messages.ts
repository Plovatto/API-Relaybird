import type { LocalizedMessage } from '../../lib/app-error.js';

export const documentsMessages = {
  DOCUMENT_DUPLICATE: {
    pt: 'Este arquivo já foi enviado para esta organização.',
    en: 'This file has already been uploaded to this organization.',
  },
} as const satisfies Record<string, LocalizedMessage>;
