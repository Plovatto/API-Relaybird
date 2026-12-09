import { hashContent } from '../../lib/content-hash.js';
import { validateUrl } from '../../lib/ssrf-guard.js';

export const normalizeDocumentUrl = (input: string): URL => {
  const url = validateUrl(input);
  url.hash = '';
  return url;
};

export const urlContentHash = (url: URL): string =>
  hashContent(new TextEncoder().encode(`url:${url.href}`));
