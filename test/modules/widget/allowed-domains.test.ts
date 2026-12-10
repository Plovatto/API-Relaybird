import { describe, expect, it } from 'vitest';
import { installationOrigin } from '../../../src/modules/widget/allowed-domains.js';

const policy = {
  allowedDomains: ['shop.example.com', '*.cdn.example.org', 'localhost:3000'],
  testMode: false,
};

describe('installationOrigin', () => {
  it.each([
    ['https://shop.example.com/cart?x=1#top', 'https://shop.example.com'],
    ['http://SHOP.example.com:8080/a', 'http://shop.example.com:8080'],
    ['https://a.cdn.example.org', 'https://a.cdn.example.org'],
    ['https://a.b.cdn.example.org/page', 'https://a.b.cdn.example.org'],
  ])('RF-WID-12 keeps the origin of %s', (pageOrigin, expected) => {
    expect(installationOrigin(pageOrigin, policy)).toBe(expected);
  });

  it.each([
    'https://cdn.example.org',
    'https://evilcdn.example.org',
    'https://shop.example.com.evil.test',
    'https://evil.test/shop.example.com',
    'https://shop.example.com@evil.test',
    'https://example.com',
    'ftp://shop.example.com',
    'javascript:alert(1)',
    'garbage',
    '',
  ])('RF-WID-12 ignores %s', (pageOrigin) => {
    expect(installationOrigin(pageOrigin, policy)).toBeNull();
  });

  it('RF-WID-12 normalizes stored entries before matching', () => {
    const matches = (entry: string, pageOrigin: string) =>
      installationOrigin(pageOrigin, { allowedDomains: [entry], testMode: false });

    expect(matches('SHOP.Example.COM', 'https://shop.example.com')).toBe(
      'https://shop.example.com',
    );
    expect(matches('*.CDN.Example.org', 'https://a.cdn.example.org')).toBe(
      'https://a.cdn.example.org',
    );
    expect(matches('shop.example.com.', 'https://shop.example.com')).toBe(
      'https://shop.example.com',
    );
    expect(matches('*.cdn.example.org.', 'https://a.cdn.example.org')).toBe(
      'https://a.cdn.example.org',
    );
    expect(matches('  shop.example.com ', 'https://shop.example.com')).toBe(
      'https://shop.example.com',
    );
    expect(matches('LOCALHOST:3000', 'http://localhost:3000')).toBeNull();
    expect(
      installationOrigin('http://localhost:3000', {
        allowedDomains: ['LOCALHOST:3000'],
        testMode: true,
      }),
    ).toBe('http://localhost:3000');
  });

  it('RF-WID-12 matches an internationalized entry against the punycode host', () => {
    const matches = (entry: string, pageOrigin: string) =>
      installationOrigin(pageOrigin, { allowedDomains: [entry], testMode: false });

    expect(matches('bücher.example', 'https://xn--bcher-kva.example/shelf')).toBe(
      'https://xn--bcher-kva.example',
    );
    expect(matches('BÜCHER.example', 'https://bücher.example')).toBe(
      'https://xn--bcher-kva.example',
    );
    expect(matches('*.bücher.example', 'https://shop.bücher.example')).toBe(
      'https://shop.xn--bcher-kva.example',
    );
    expect(matches('bücher.example', 'https://example.com')).toBeNull();
  });

  it('RF-WID-12 still rejects a wildcard that only holds the bare suffix after normalizing', () => {
    expect(
      installationOrigin('https://cdn.example.org', {
        allowedDomains: ['*.CDN.example.org.'],
        testMode: false,
      }),
    ).toBeNull();
  });

  it('ignores a missing page origin and an empty domain list', () => {
    expect(installationOrigin(undefined, policy)).toBeNull();
    expect(
      installationOrigin('https://shop.example.com', { allowedDomains: [], testMode: true }),
    ).toBeNull();
  });

  it('RF-WID-08 accepts localhost only while test mode is on', () => {
    expect(installationOrigin('http://localhost:3000/page', policy)).toBeNull();
    expect(installationOrigin('http://localhost:3000/page', { ...policy, testMode: true })).toBe(
      'http://localhost:3000',
    );
    expect(installationOrigin('http://localhost:4000', { ...policy, testMode: true })).toBeNull();
  });

  it('RF-WID-08 accepts 127.0.0.1 with a port only while test mode is on', () => {
    const local = { allowedDomains: ['127.0.0.1'], testMode: false };

    expect(installationOrigin('http://127.0.0.1:5173', local)).toBeNull();
    expect(installationOrigin('http://127.0.0.1:5173', { ...local, testMode: true })).toBe(
      'http://127.0.0.1:5173',
    );
  });
});
