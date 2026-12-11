import { createHmac } from 'node:crypto';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { WEBHOOK_SIGNATURE } from '../../../src/config/webhooks.js';
import {
  signatureHeader,
  verifySignature,
} from '../../../src/modules/webhooks/webhook-signature.js';

const secret = 'whsec_known-secret-for-vectors';
const body = '{"id":"evt_1","type":"webhook.test"}';
const t = 1_800_000_000;
const now = new Date(t * 1000);
const tolerance = WEBHOOK_SIGNATURE.toleranceSeconds;

describe('webhook signature', () => {
  it('SEG-15 the signature is HMAC-SHA256 of t, a dot and the body, keyed by the full secret', () => {
    const expected = createHmac('sha256', secret)
      .update(`${String(t)}.${body}`)
      .digest('hex');
    expect(signatureHeader(secret, body, t)).toBe(`t=${String(t)},v1=${expected}`);
    expect(expected).toBe('1123ce36c5c40dde0b51421b98efddba06698e405f9e2f9bdf9bffb9ba20a36b');
  });

  it('SEG-15 verify accepts a fresh valid signature', () => {
    expect(verifySignature(signatureHeader(secret, body, t), body, secret, now, tolerance)).toBe(
      true,
    );
  });

  it('SEG-15 verify rejects a changed body', () => {
    const header = signatureHeader(secret, body, t);
    expect(verifySignature(header, `${body} `, secret, now, tolerance)).toBe(false);
  });

  it('SEG-15 verify rejects another secret', () => {
    const header = signatureHeader(secret, body, t);
    expect(verifySignature(header, body, 'whsec_other', now, tolerance)).toBe(false);
  });

  it('SEG-15 verify rejects t older than 5 minutes and accepts exactly 5 minutes', () => {
    const header = signatureHeader(secret, body, t);
    const atLimit = new Date((t + tolerance) * 1000);
    const past = new Date((t + tolerance + 1) * 1000);
    expect(verifySignature(header, body, secret, atLimit, tolerance)).toBe(true);
    expect(verifySignature(header, body, secret, past, tolerance)).toBe(false);
  });

  it('SEG-15 verify rejects a t from the future beyond the tolerance', () => {
    const header = signatureHeader(secret, body, t);
    const earlier = new Date((t - tolerance - 1) * 1000);
    expect(verifySignature(header, body, secret, earlier, tolerance)).toBe(false);
  });

  it('SEG-15 verify rejects a signature signed for a different t', () => {
    const signature = signatureHeader(secret, body, t).split(',v1=')[1] ?? '';
    const forged = `t=${String(t + 1)},v1=${signature}`;
    expect(verifySignature(forged, body, secret, now, tolerance)).toBe(false);
  });

  it('SEG-15 verify accepts the header with extra spaces', () => {
    const [timestamp, signature] = signatureHeader(secret, body, t).split(',');
    expect(
      verifySignature(` ${timestamp ?? ''} , ${signature ?? ''} `, body, secret, now, tolerance),
    ).toBe(true);
  });

  it('SEG-15 verify rejects malformed headers', () => {
    expect(verifySignature('', body, secret, now, tolerance)).toBe(false);
    expect(verifySignature('garbage', body, secret, now, tolerance)).toBe(false);
    expect(verifySignature(`t=${String(t)}`, body, secret, now, tolerance)).toBe(false);
    expect(verifySignature('v1=abcd', body, secret, now, tolerance)).toBe(false);
    expect(verifySignature(`t=${String(t)},v1=zz`, body, secret, now, tolerance)).toBe(false);
    expect(verifySignature(`t=${String(t)},v1=abc`, body, secret, now, tolerance)).toBe(false);
    expect(verifySignature(`t=abc,v1=abcd`, body, secret, now, tolerance)).toBe(false);
  });

  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, 1e21])(
    'SEG-15 signatureHeader refuses the timestamp %s',
    (invalid) => {
      expect(() => signatureHeader(secret, body, invalid)).toThrow(RangeError);
    },
  );

  it('SEG-15 signatureHeader accepts zero and the largest safe integer', () => {
    expect(signatureHeader(secret, body, 0).startsWith('t=0,v1=')).toBe(true);
    expect(
      signatureHeader(secret, body, Number.MAX_SAFE_INTEGER).startsWith(
        `t=${String(Number.MAX_SAFE_INTEGER)},v1=`,
      ),
    ).toBe(true);
  });

  it('SEG-15 verify accepts any listed v1 signature that matches', () => {
    const header = `${signatureHeader(secret, body, t)},v1=00ff`;
    expect(verifySignature(header, body, secret, now, tolerance)).toBe(true);
  });

  it('SEG-15 verifySignature accepts what signatureHeader produces for any body', () => {
    fc.assert(
      fc.property(fc.string(), fc.string({ minLength: 1 }), (anyBody, anySecret) => {
        const header = signatureHeader(anySecret, anyBody, t);
        return verifySignature(header, anyBody, anySecret, now, tolerance);
      }),
    );
  });
});
