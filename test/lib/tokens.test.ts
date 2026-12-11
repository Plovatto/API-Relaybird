import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createRecoveryCodeHasher,
  formatRecoveryCode,
  generateRecoveryCodes,
  generateSessionToken,
  generateVisitorToken,
  hashToken,
  isVisitorToken,
  normalizeRecoveryCode,
  RECOVERY_CODE_ALPHABET,
  tokensMatch,
} from '../../src/lib/tokens.js';

const keyA = Buffer.alloc(32, 1).toString('base64');
const keyB = Buffer.alloc(32, 2).toString('base64');

describe('session tokens', () => {
  it('SEG-04 session token has 32 random bytes and only its SHA-256 is derived for storage', () => {
    const token = generateSessionToken();

    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    expect(token).not.toBe(generateSessionToken());
    expect(hashToken(token)).toBe(createHash('sha256').update(token).digest('hex'));
    expect(hashToken(token)).toHaveLength(64);
  });
});

describe('visitor tokens', () => {
  it('SEG-04 visitor token is vt_ plus 32 random bytes in base64url and is recognized by its shape', () => {
    const token = generateVisitorToken();

    expect(token.startsWith('vt_')).toBe(true);
    expect(Buffer.from(token.slice(3), 'base64url')).toHaveLength(32);
    expect(token).not.toBe(generateVisitorToken());
    expect(isVisitorToken(token)).toBe(true);
  });

  it('RN-18 rejects anything that is not a visitor token', () => {
    const token = generateVisitorToken();

    for (const value of [
      undefined,
      null,
      42,
      '',
      'vt_',
      'vt_short',
      token.slice(3),
      `${token}A`,
      `${token} `,
      `${token.slice(0, -1)}+`,
      generateSessionToken(),
    ]) {
      expect(isVisitorToken(value)).toBe(false);
    }
  });
});

describe('recovery codes', () => {
  it('generates 8 distinct codes of 10 characters from the allowed alphabet', () => {
    const codes = generateRecoveryCodes();

    expect(codes).toHaveLength(8);
    expect(new Set(codes).size).toBe(8);
    for (const code of codes) {
      expect(code).toHaveLength(10);
      expect(code).toMatch(new RegExp(`^[${RECOVERY_CODE_ALPHABET}]{10}$`));
    }
  });

  it('keeps ambiguous characters out of the alphabet', () => {
    expect(RECOVERY_CODE_ALPHABET).toHaveLength(31);
    for (const char of '01OIL') {
      expect(RECOVERY_CODE_ALPHABET).not.toContain(char);
    }
  });

  it('formats as two groups and normalizes back to the original', () => {
    const [code = ''] = generateRecoveryCodes(1);

    const shown = formatRecoveryCode(code);

    expect(shown).toMatch(/^[A-Z0-9]{5}-[A-Z0-9]{5}$/);
    expect(normalizeRecoveryCode(shown)).toBe(code);
    expect(normalizeRecoveryCode(` ${shown.toLowerCase().replace('-', ' ')} `)).toBe(code);
  });

  it('hashes the normalized code and matches it in any accepted spelling', () => {
    const hasher = createRecoveryCodeHasher(keyA);
    const [code = ''] = generateRecoveryCodes(1);
    const stored = hasher.hash(code);

    expect(hasher.matches(formatRecoveryCode(code).toLowerCase(), stored)).toBe(true);
    expect(hasher.matches('ZZZZZ-ZZZZZ', stored)).toBe(false);
    expect(hasher.matches(code, 'not-hex')).toBe(false);
  });

  it('SEG-04 HMAC differs with another key', () => {
    const [code = ''] = generateRecoveryCodes(1);

    expect(createRecoveryCodeHasher(keyA).hash(code)).not.toBe(
      createRecoveryCodeHasher(keyB).hash(code),
    );
    expect(createRecoveryCodeHasher(keyA).hash(code)).toBe(
      createRecoveryCodeHasher(keyA).hash(code),
    );
  });
});

describe('token comparison', () => {
  it('SEG-16 matches equal tokens and rejects other values of any length', () => {
    expect(tokensMatch('operator-token', 'operator-token')).toBe(true);
    expect(tokensMatch('operator-token', 'operator-tokeN')).toBe(false);
    expect(tokensMatch('operator-token', 'operator-token-longer')).toBe(false);
    expect(tokensMatch('operator-token', '')).toBe(false);
    expect(tokensMatch('', '')).toBe(false);
  });
});
