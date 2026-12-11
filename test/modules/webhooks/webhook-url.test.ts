import { describe, expect, it } from 'vitest';
import {
  assertWebhookUrl,
  WebhookUrlBlockedError,
} from '../../../src/modules/webhooks/webhook-url.js';

const publicResolver = () => Promise.resolve(['93.184.216.34']);

const privateResolver = () => Promise.resolve(['10.0.0.8']);

const failingResolver = (): Promise<string[]> => Promise.reject(new Error('ENOTFOUND'));

const reasonOf = async (
  raw: string,
  options: { production: boolean; resolver?: () => Promise<string[]> },
): Promise<string | undefined> => {
  try {
    await assertWebhookUrl(raw, options);
    return undefined;
  } catch (error) {
    if (error instanceof WebhookUrlBlockedError) return error.reason;
    throw error;
  }
};

describe('assertWebhookUrl in production', () => {
  const production = { production: true, resolver: publicResolver };

  it('RF-HOOK-01 accepts a public https url on port 443', async () => {
    const checked = await assertWebhookUrl('https://hooks.example.com:443/relaybird', production);

    expect(checked.loopback).toBe(false);
    expect(checked.url.hostname).toBe('hooks.example.com');
  });

  it.each([
    ['an http url', 'http://hooks.example.com/relaybird', 'scheme'],
    ['an http url on port 443', 'http://hooks.example.com:443/relaybird', 'scheme'],
    ['a non-443 port', 'https://hooks.example.com:8443/relaybird', 'port'],
    ['credentials', 'https://user:pass@hooks.example.com/relaybird', 'credentials'],
    ['a fragment', 'https://hooks.example.com/relaybird#top', 'invalid'],
    ['a malformed url', '//hooks', 'invalid'],
    ['an ftp url', 'ftp://hooks.example.com/relaybird', 'scheme'],
    ['over 2,048 characters', `https://hooks.example.com/${'a'.repeat(2048)}`, 'invalid'],
  ])('RF-HOOK-01 refuses %s', async (_label, url, reason) => {
    expect(await reasonOf(url, production)).toBe(reason);
  });

  it.each(['http://localhost:5678/hook', 'http://127.0.0.1:5678/hook', 'http://[::1]:5678/hook'])(
    'SEG-12 refuses %s whatever the organization settings',
    async (url) => {
      expect(await reasonOf(url, production)).toBe('scheme');
    },
  );

  it.each(['https://127.0.0.1/hook', 'https://[::1]/hook'])(
    'SEG-12 refuses %s as a private address',
    async (url) => {
      expect(await reasonOf(url, production)).toBe('private_address');
    },
  );

  it('SEG-12 refuses a host that resolves to a private address', async () => {
    expect(
      await reasonOf('https://hooks.example.com/x', {
        production: true,
        resolver: privateResolver,
      }),
    ).toBe('private_address');
  });

  it('SEG-12 refuses a host that does not resolve', async () => {
    expect(
      await reasonOf('https://hooks.example.com/x', {
        production: true,
        resolver: failingResolver,
      }),
    ).toBe('unresolvable');
  });
});

describe('assertWebhookUrl outside production', () => {
  const development = { production: false, resolver: privateResolver };

  it.each([
    'http://localhost:5678/webhook/relaybird',
    'https://localhost:8443/hook',
    'http://127.0.0.1:5678/hook',
    'http://[::1]:5678/hook',
  ])('RF-HOOK-01 pins %s to loopback without the public check', async (url) => {
    const checked = await assertWebhookUrl(url, development);

    expect(checked.loopback).toBe(true);
  });

  it('RF-HOOK-01 still applies the production rules to every other host', async () => {
    expect(await reasonOf('http://hooks.example.com/x', development)).toBe('scheme');
    expect(await reasonOf('https://hooks.example.com/x', development)).toBe('private_address');
    expect(await reasonOf('https://hooks.example.com:8443/x', development)).toBe('port');
  });

  it('SEG-12 refuses credentials on a loopback address', async () => {
    expect(await reasonOf('http://user:pass@localhost:5678/hook', development)).toBe('credentials');
  });
});
