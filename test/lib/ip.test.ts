import { describe, expect, it } from 'vitest';
import { approximateIp } from '../../src/lib/ip.js';

describe('approximateIp', () => {
  it('RF-AUTH-05 keeps the /24 of an IPv4 address', () => {
    expect(approximateIp('203.0.113.77')).toBe('203.0.113.0');
  });

  it('RF-AUTH-05 keeps the /24 of an IPv4-mapped IPv6 address', () => {
    expect(approximateIp('::ffff:203.0.113.77')).toBe('203.0.113.0');
  });

  it('RF-AUTH-05 keeps the /48 of an IPv6 address', () => {
    expect(approximateIp('2001:db8:abcd:1234::1')).toBe('2001:db8:abcd::');
    expect(approximateIp('2001:0DB8:abcd:1234:0:0:0:1')).toBe('2001:db8:abcd::');
  });

  it('RF-AUTH-05 stores nothing for a missing or invalid address', () => {
    expect(approximateIp(undefined)).toBeNull();
    expect(approximateIp('not-an-ip')).toBeNull();
  });
});
