import { describe, expect, it, vi } from 'vitest';
import {
  isBlockedAddress,
  resolvePublicAddresses,
  validateUrl,
  type HostResolver,
} from '../../src/lib/ssrf-guard.js';
import { UrlBlockedError, UrlUnreachableError } from '../../src/lib/url-errors.js';

const blockedIPv4 = [
  '0.0.0.0',
  '0.255.255.255',
  '10.0.0.1',
  '10.255.255.255',
  '100.64.0.1',
  '100.127.255.255',
  '127.0.0.1',
  '127.255.255.254',
  '169.254.0.1',
  '169.254.169.254',
  '172.16.0.1',
  '172.31.255.255',
  '192.0.0.8',
  '192.0.2.1',
  '192.168.0.1',
  '192.168.255.255',
  '198.18.0.1',
  '198.19.255.255',
  '198.51.100.7',
  '203.0.113.9',
  '224.0.0.1',
  '239.255.255.255',
  '240.0.0.1',
  '255.255.255.255',
];

const blockedIPv6 = [
  '::',
  '::1',
  '::7f00:1',
  '100::1',
  '2001::1',
  '2001:db8::1',
  '2001:db8:ffff::1',
  '64:ff9b:1::1',
  'fc00::1',
  'fd00:ec2::254',
  'fdff:ffff::1',
  'fe80::1',
  'febf::1',
  'ff02::1',
];

const blockedEmbedded = [
  '::ffff:127.0.0.1',
  '::ffff:7f00:1',
  '::ffff:10.0.0.1',
  '::ffff:169.254.169.254',
  '::ffff:a9fe:a9fe',
  '::ffff:192.168.1.1',
  '::ffff:0.0.0.0',
  '0:0:0:0:0:ffff:7f00:1',
  '64:ff9b::7f00:1',
  '64:ff9b::169.254.169.254',
  '64:ff9b::a00:1',
  '2002:7f00:1::',
  '2002:a9fe:a9fe::1',
];

const publicAddresses = [
  '1.1.1.1',
  '8.8.8.8',
  '93.184.216.34',
  '100.63.255.255',
  '100.128.0.1',
  '172.15.255.255',
  '172.32.0.1',
  '198.17.255.255',
  '198.20.0.1',
  '223.255.255.255',
  '2606:4700:4700::1111',
  '2001:4860:4860::8888',
  '::ffff:8.8.8.8',
  '::ffff:808:808',
  '64:ff9b::808:808',
  '2002:808:808::1',
];

describe('SEG-12 address classification', () => {
  it.each(blockedIPv4)('blocks the IPv4 address %s', (address) => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  it.each(blockedIPv6)('blocks the IPv6 address %s', (address) => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  it.each(blockedEmbedded)('blocks the IPv4-mapped, NAT64 or 6to4 form %s', (address) => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  it.each(publicAddresses)('allows the public address %s', (address) => {
    expect(isBlockedAddress(address)).toBe(false);
  });

  it.each(['', 'example.com', '0x7f.0.0.1', '2130706433', '127.1', 'fe80::1%eth0', '1.2.3'])(
    'blocks the value %j that is not a canonical IP address',
    (value) => {
      expect(isBlockedAddress(value)).toBe(true);
    },
  );
});

describe('SEG-12 URL validation', () => {
  it.each([
    'https://example.com/path?q=1#section',
    'http://example.com',
    'http://example.com:80/',
    'https://example.com:443/',
    'http://example.com:443/',
    'https://example.com:80/',
    'https://[2606:4700:4700::1111]/',
  ])('accepts %s', (input) => {
    expect(validateUrl(input)).toBeInstanceOf(URL);
  });

  it.each([
    'ftp://example.com/file',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:text/html,hello',
    'gopher://example.com',
    'ws://example.com',
    'http://example.com:8080/',
    'https://example.com:8443/',
    'http://example.com:22/',
    'http://example.com:3000/',
    'http://user@example.com/',
    'http://user:secret@example.com/',
    'http://:secret@example.com/',
    'not a url',
    '',
    '//example.com',
    'http://',
  ])('blocks %j', (input) => {
    expect(() => validateUrl(input)).toThrow(UrlBlockedError);
  });
});

describe('SEG-12 address resolution', () => {
  it.each([
    'http://127.0.0.1/',
    'http://10.0.0.1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:7f00:1]/',
    'http://[fe80::1]/',
    'http://[fd00:ec2::254]/',
    'http://[64:ff9b::7f00:1]/',
    'http://2130706433/',
    'http://0x7f000001/',
    'http://0x7f.0.0.1/',
    'http://0177.0.0.1/',
    'http://017700000001/',
    'http://127.1/',
    'http://0/',
    'http://0.0.0.0/',
    'http://2852039166/',
  ])('blocks the literal host in %s without asking the resolver', async (input) => {
    const resolver = vi.fn(() => Promise.resolve(['93.184.216.34']));

    await expect(resolvePublicAddresses(validateUrl(input), resolver)).rejects.toThrow(
      UrlBlockedError,
    );
    expect(resolver).not.toHaveBeenCalled();
  });

  it('allows public literal hosts without asking the resolver', async () => {
    const resolver = vi.fn(() => Promise.resolve([]));

    const addresses = await resolvePublicAddresses(validateUrl('https://8.8.8.8/'), resolver);

    expect(addresses).toEqual([{ address: '8.8.8.8', family: 4 }]);
    expect(resolver).not.toHaveBeenCalled();
  });

  it.each(['127.0.0.1', '10.1.2.3', '169.254.169.254', '::1', '::ffff:7f00:1', 'fd12::1'])(
    'blocks a name that resolves to %s',
    async (address) => {
      const resolver = () => Promise.resolve([address]);

      await expect(
        resolvePublicAddresses(validateUrl('http://internal.example.com/'), resolver),
      ).rejects.toThrow(UrlBlockedError);
    },
  );

  it('SEG-12 blocks a host that resolves to one public and one private address', async () => {
    const resolver = () => Promise.resolve(['93.184.216.34', '10.0.0.5']);

    await expect(
      resolvePublicAddresses(validateUrl('http://mixed.example.com/'), resolver),
    ).rejects.toThrow(UrlBlockedError);
  });

  it('allows names that resolve only to public IPv4 and IPv6 addresses', async () => {
    const resolver = () => Promise.resolve(['93.184.216.34', '2606:4700:4700::1111']);

    const addresses = await resolvePublicAddresses(validateUrl('https://example.com/'), resolver);

    expect(addresses).toEqual([
      { address: '93.184.216.34', family: 4 },
      { address: '2606:4700:4700::1111', family: 6 },
    ]);
  });

  it('asks the resolver once, with the bare hostname', async () => {
    const resolver = vi.fn<HostResolver>(() => Promise.resolve(['93.184.216.34']));

    await resolvePublicAddresses(validateUrl('https://example.com:443/a/b'), resolver);

    expect(resolver).toHaveBeenCalledExactlyOnceWith('example.com');
  });

  it('reports a lookup failure or an empty answer as unreachable, not blocked', async () => {
    const failing = () => Promise.reject(new Error('ENOTFOUND'));
    const empty = () => Promise.resolve([]);
    const url = validateUrl('https://missing.example.com/');

    await expect(resolvePublicAddresses(url, failing)).rejects.toThrow(UrlUnreachableError);
    await expect(resolvePublicAddresses(url, empty)).rejects.toThrow(UrlUnreachableError);
  });

  it('blocks a resolver answer that is not an IP address', async () => {
    const resolver = () => Promise.resolve(['not-an-ip']);

    await expect(
      resolvePublicAddresses(validateUrl('https://example.com/'), resolver),
    ).rejects.toThrow(UrlBlockedError);
  });
});
