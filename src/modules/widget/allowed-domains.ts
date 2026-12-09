import { parseDomainEntry, WIDGET_LOCAL_HOSTS, WILDCARD_PREFIX } from './domain-entries.js';

const WEB_PROTOCOLS = new Set(['http:', 'https:']);

export interface DomainPolicy {
  allowedDomains: readonly string[];
  testMode: boolean;
}

const normalizeEntry = (raw: string): string | null => {
  const trimmed = raw.trim();
  const result = parseDomainEntry(trimmed.endsWith('.') ? trimmed.slice(0, -1) : trimmed, true);
  return result.valid ? result.value : null;
};

const matchesEntry = (rawEntry: string, url: URL): boolean => {
  const entry = normalizeEntry(rawEntry);
  if (entry === null) return false;
  if (entry.startsWith(WILDCARD_PREFIX)) {
    const suffix = entry.slice(1);
    return url.hostname.length > suffix.length && url.hostname.endsWith(suffix);
  }
  return entry === url.hostname || entry === url.host;
};

export const installationOrigin = (
  pageOrigin: string | undefined,
  { allowedDomains, testMode }: DomainPolicy,
): string | null => {
  if (pageOrigin === undefined) return null;
  let url: URL;
  try {
    url = new URL(pageOrigin);
  } catch {
    return null;
  }
  if (!WEB_PROTOCOLS.has(url.protocol)) return null;
  if (WIDGET_LOCAL_HOSTS.includes(url.hostname) && !testMode) return null;
  return allowedDomains.some((entry) => matchesEntry(entry, url)) ? url.origin : null;
};
