import { DOCUMENT_TITLE_MAX_LENGTH, DOCUMENT_UNTITLED } from '../../config/documents.js';

const PATH_SEPARATORS = /[\\/]/;
const CONTROL_CHARACTERS = /\p{Cc}/gu;

export const documentTitleFrom = (fileName: string): string => {
  const base = fileName.split(PATH_SEPARATORS).pop() ?? '';
  const cleaned = base.normalize('NFC').replace(CONTROL_CHARACTERS, '').trim();
  const limited = Array.from(cleaned).slice(0, DOCUMENT_TITLE_MAX_LENGTH).join('').trim();
  return limited === '' ? DOCUMENT_UNTITLED : limited;
};
