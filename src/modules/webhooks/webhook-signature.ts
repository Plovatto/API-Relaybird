import { createHmac, timingSafeEqual } from 'node:crypto';
import { WEBHOOK_SIGNATURE } from '../../config/webhooks.js';

const sign = (secret: string, body: string, t: number): Buffer =>
  createHmac('sha256', secret)
    .update(`${String(t)}.${body}`)
    .digest();

export const signatureHeader = (secret: string, body: string, t: number): string => {
  if (!Number.isSafeInteger(t) || t < 0) {
    throw new RangeError('The signature timestamp must be a non-negative safe integer');
  }
  return `t=${String(t)},${WEBHOOK_SIGNATURE.scheme}=${sign(secret, body, t).toString('hex')}`;
};

const HEX_SIGNATURE = /^[0-9a-f]+$/;
const UNIX_SECONDS = /^\d{1,15}$/;

const parseHeader = (header: string): { t: number; signatures: Buffer[] } | null => {
  let t: number | null = null;
  const signatures: Buffer[] = [];
  for (const part of header.split(',')) {
    const separator = part.indexOf('=');
    if (separator === -1) continue;
    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (name === 't' && UNIX_SECONDS.test(value)) {
      t = Number(value);
    } else if (
      name === WEBHOOK_SIGNATURE.scheme &&
      value.length % 2 === 0 &&
      HEX_SIGNATURE.test(value)
    ) {
      signatures.push(Buffer.from(value, 'hex'));
    }
  }
  return t === null || signatures.length === 0 ? null : { t, signatures };
};

export const verifySignature = (
  header: string,
  body: string,
  secret: string,
  now: Date,
  toleranceSeconds: number,
): boolean => {
  const parsed = parseHeader(header);
  if (parsed === null) return false;
  const nowSeconds = Math.floor(now.getTime() / 1000);
  if (Math.abs(nowSeconds - parsed.t) > toleranceSeconds) return false;
  const expected = sign(secret, body, parsed.t);
  return parsed.signatures.some(
    (candidate) => candidate.length === expected.length && timingSafeEqual(candidate, expected),
  );
};
