import { describe, expect, it } from 'vitest';
import { clientAddress } from '../../src/sockets/client-address.js';

const handshake = (forwarded?: string | string[]) => ({
  address: '10.0.0.2',
  headers: forwarded === undefined ? {} : { 'x-forwarded-for': forwarded },
});

describe('socket client address', () => {
  it('PRIV-03 ignores X-Forwarded-For when no proxy is trusted', () => {
    expect(clientAddress(handshake('203.0.113.9'), 0)).toBe('10.0.0.2');
    expect(clientAddress(handshake(), 0)).toBe('10.0.0.2');
  });

  it('takes the address the trusted proxies saw, like Express trust proxy hops', () => {
    expect(clientAddress(handshake('198.51.100.1, 203.0.113.9'), 1)).toBe('203.0.113.9');
    expect(clientAddress(handshake('198.51.100.1, 203.0.113.9'), 2)).toBe('198.51.100.1');
    expect(clientAddress(handshake(['198.51.100.1', '203.0.113.9']), 5)).toBe('198.51.100.1');
    expect(clientAddress(handshake(), 1)).toBe('10.0.0.2');
  });
});
