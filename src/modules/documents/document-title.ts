import { DOCUMENT_TITLE_MAX_LENGTH, DOCUMENT_UNTITLED } from '../../config/documents.js';

const PATH_SEPARATORS = /[\\/]/;
const CONTROL_CHARACTERS = /\p{Cc}/gu;

const cleanTitle = (value: string): string => {
  const cleaned = value.normalize('NFC').replace(CONTROL_CHARACTERS, '').trim();
  const limited = Array.from(cleaned).slice(0, DOCUMENT_TITLE_MAX_LENGTH).join('').trim();
  return limited === '' ? DOCUMENT_UNTITLED : limited;
};

export const documentTitleFrom = (fileName: string): string =>
  cleanTitle(fileName.split(PATH_SEPARATORS).pop() ?? '');

const decodePath = (pathname: string): string => {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
};

export const urlTitleFrom = (url: URL): string => {
  const path = url.pathname === '/' ? '' : decodePath(url.pathname);
  return cleanTitle(`${url.hostname}${path}`);
};
