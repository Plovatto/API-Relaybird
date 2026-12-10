import { isIP } from 'node:net';
import { domainToASCII } from 'node:url';

export const WIDGET_LOCAL_HOSTS: readonly string[] = ['localhost', '127.0.0.1'];

export const DOMAIN_ENTRY_PROBLEMS = [
  'empty',
  'scheme',
  'path',
  'port',
  'host',
  'local_host',
  'wildcard',
] as const;

export type DomainEntryProblem = (typeof DOMAIN_ENTRY_PROBLEMS)[number];

export type DomainEntryResult =
  { valid: true; value: string } | { valid: false; problem: DomainEntryProblem };

export const DOMAIN_ENTRY_MESSAGES: Readonly<Record<DomainEntryProblem, string>> = {
  empty: 'must not be empty',
  scheme: 'must not include a scheme such as https://',
  path: 'must be a hostname without path, query, credentials or spaces',
  port: 'must not include a port',
  host: 'must be a valid hostname with at least two labels, such as example.com',
  local_host: 'localhost and 127.0.0.1 are accepted only while test mode is on',
  wildcard: 'a wildcard is not allowed on localhost or 127.0.0.1',
};

export const WILDCARD_PREFIX = '*.';
const MAX_HOST_LENGTH = 253;
const MAX_PORT = 65_535;
const HOST_PATTERN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;
const NOT_HOST_CHARACTERS = /[\s/\\?#@]/;
const PORT_PATTERN = /^[1-9][0-9]{0,4}$/;

const invalid = (problem: DomainEntryProblem): DomainEntryResult => ({ valid: false, problem });

const valid = (value: string): DomainEntryResult => ({ valid: true, value });

const isLocalHost = (host: string): boolean => WIDGET_LOCAL_HOSTS.includes(host);

const isPort = (value: string): boolean => PORT_PATTERN.test(value) && Number(value) <= MAX_PORT;

export const parseDomainEntry = (raw: string, testMode: boolean): DomainEntryResult => {
  const entry = raw.trim().toLowerCase();
  if (entry === '') return invalid('empty');
  if (entry.includes('://')) return invalid('scheme');
  if (NOT_HOST_CHARACTERS.test(entry)) return invalid('path');

  const wildcard = entry.startsWith(WILDCARD_PREFIX);
  const [hostPart = '', port, ...extra] = (wildcard ? entry.slice(2) : entry).split(':');
  const host = domainToASCII(hostPart);
  if (
    extra.length > 0 ||
    host === '' ||
    host.length > MAX_HOST_LENGTH ||
    !HOST_PATTERN.test(host)
  ) {
    return invalid('host');
  }

  if (isLocalHost(host)) {
    if (!testMode) return invalid('local_host');
    if (wildcard) return invalid('wildcard');
    if (port === undefined) return valid(host);
    return isPort(port) ? valid(`${host}:${port}`) : invalid('port');
  }
  if (port !== undefined) return invalid('port');
  if (isIP(host) !== 0 || !host.includes('.')) return invalid('host');
  return valid(wildcard ? `${WILDCARD_PREFIX}${host}` : host);
};

export const normalizeAllowedDomains = (
  entries: readonly string[],
  testMode: boolean,
): string[] => {
  const domains = new Set<string>();
  for (const entry of entries) {
    const result = parseDomainEntry(entry, testMode);
    if (result.valid) domains.add(result.value);
  }
  return [...domains];
};
