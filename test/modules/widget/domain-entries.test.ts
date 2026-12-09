import { describe, expect, it } from 'vitest';
import {
  normalizeAllowedDomains,
  parseDomainEntry,
  type DomainEntryProblem,
} from '../../../src/modules/widget/domain-entries.js';

const problemOf = (entry: string, testMode = false): DomainEntryProblem | undefined => {
  const result = parseDomainEntry(entry, testMode);
  return result.valid ? undefined : result.problem;
};

describe('allowed domain entries', () => {
  it.each([
    ['example.com', 'example.com'],
    ['  Shop.Example.COM  ', 'shop.example.com'],
    ['*.example.com', '*.example.com'],
    ['*.Example.com', '*.example.com'],
    ['münchen.de', 'xn--mnchen-3ya.de'],
    ['*.münchen.de', '*.xn--mnchen-3ya.de'],
  ])('RF-WID-08 %s is stored as %s', (entry, expected) => {
    expect(parseDomainEntry(entry, false)).toEqual({ valid: true, value: expected });
  });

  it.each([
    ['', 'empty'],
    ['   ', 'empty'],
    ['https://example.com', 'scheme'],
    ['ftp://example.com', 'scheme'],
    ['example.com/pricing', 'path'],
    ['example.com?x=1', 'path'],
    ['user@example.com', 'path'],
    ['exa mple.com', 'path'],
    ['example.com:8080', 'port'],
    ['*.example.com:443', 'port'],
    ['localhost', 'local_host'],
    ['127.0.0.1:3000', 'local_host'],
    ['intranet', 'host'],
    ['*.com', 'host'],
    ['10.0.0.1', 'host'],
    ['[::1]', 'host'],
    ['a:b:c', 'host'],
    ['-bad.example.com', 'host'],
    ['bad..example.com', 'host'],
    ['exa_mple.com', 'host'],
    [`${'a'.repeat(64)}.example.com`, 'host'],
  ] as const)('RF-WID-08 %j is rejected as %s', (entry, problem) => {
    expect(problemOf(entry)).toBe(problem);
  });

  it.each([
    ['localhost', 'localhost'],
    ['LOCALHOST:3000', 'localhost:3000'],
    ['127.0.0.1', '127.0.0.1'],
    ['127.0.0.1:5173', '127.0.0.1:5173'],
  ])('RF-WID-08 %s is accepted as %s only in test mode', (entry, expected) => {
    expect(parseDomainEntry(entry, true)).toEqual({ valid: true, value: expected });
    expect(problemOf(entry, false)).toBe('local_host');
  });

  it.each([
    ['localhost:0', 'port'],
    ['localhost:65536', 'port'],
    ['localhost:abc', 'port'],
    ['localhost:03000', 'port'],
    ['*.localhost', 'wildcard'],
    ['192.168.0.1', 'host'],
    ['example.com:3000', 'port'],
  ] as const)('RF-WID-08 %s is still rejected as %s in test mode', (entry, problem) => {
    expect(problemOf(entry, true)).toBe(problem);
  });

  it('RF-WID-08 duplicates collapse after normalization and the order is kept', () => {
    expect(
      normalizeAllowedDomains(['b.com', 'A.com', 'a.com', '*.a.com', 'B.COM', 'nope://x'], false),
    ).toEqual(['b.com', 'a.com', '*.a.com']);
  });
});
