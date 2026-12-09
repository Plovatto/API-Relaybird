import type { LocalizedMessage } from '../../lib/app-error.js';

export const documentsMessages = {
  DOCUMENT_DUPLICATE: {
    pt: 'Este arquivo já foi enviado para esta organização.',
    en: 'This file has already been uploaded to this organization.',
  },
  INVALID_TRANSITION: {
    pt: 'Este documento não pode ser reprocessado no estado atual.',
    en: 'This document cannot be reprocessed in its current state.',
  },
} as const satisfies Record<string, LocalizedMessage>;
