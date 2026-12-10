import {
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';
import { VISITOR_TOKEN } from '../config/widget.js';

export const SESSION_TOKEN_BYTES = 32;
export const RECOVERY_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const RECOVERY_CODE_LENGTH = 10;
export const RECOVERY_CODE_COUNT = 8;
export const RECOVERY_CODE_HKDF_INFO = 'recovery-codes';

const RECOVERY_CODE_SEPARATORS = /[\s-]/g;

export const generateSessionToken = (): string =>
  randomBytes(SESSION_TOKEN_BYTES).toString('base64url');

export const hashToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

const VISITOR_TOKEN_BODY_LENGTH = Math.ceil((VISITOR_TOKEN.randomBytes * 4) / 3);

const VISITOR_TOKEN_PATTERN = new RegExp(
  `^${VISITOR_TOKEN.prefix}[A-Za-z0-9_-]{${String(VISITOR_TOKEN_BODY_LENGTH)}}$`,
);

export const generateVisitorToken = (): string =>
  `${VISITOR_TOKEN.prefix}${randomBytes(VISITOR_TOKEN.randomBytes).toString('base64url')}`;

export const isVisitorToken = (value: unknown): value is string =>
  typeof value === 'string' && VISITOR_TOKEN_PATTERN.test(value);

const generateRecoveryCode = (): string =>
  Array.from({ length: RECOVERY_CODE_LENGTH }, () =>
    RECOVERY_CODE_ALPHABET.charAt(randomInt(RECOVERY_CODE_ALPHABET.length)),
  ).join('');

export const generateRecoveryCodes = (count: number = RECOVERY_CODE_COUNT): string[] => {
  const codes = new Set<string>();
  while (codes.size < count) {
    codes.add(generateRecoveryCode());
  }
  return [...codes];
};

export const formatRecoveryCode = (code: string): string => {
  const half = RECOVERY_CODE_LENGTH / 2;
  return `${code.slice(0, half)}-${code.slice(half)}`;
};

export const normalizeRecoveryCode = (input: string): string =>
  input.replace(RECOVERY_CODE_SEPARATORS, '').toUpperCase();

export interface RecoveryCodeHasher {
  hash(code: string): string;
  matches(code: string, storedHash: string): boolean;
}

export const createRecoveryCodeHasher = (encryptionKey: string): RecoveryCodeHasher => {
  const key = Buffer.from(
    hkdfSync('sha256', Buffer.from(encryptionKey, 'base64'), '', RECOVERY_CODE_HKDF_INFO, 32),
  );

  const hash = (code: string): string =>
    createHmac('sha256', key).update(normalizeRecoveryCode(code)).digest('hex');

  const matches = (code: string, storedHash: string): boolean => {
    const expected = Buffer.from(hash(code), 'hex');
    const actual = Buffer.from(storedHash, 'hex');
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  };

  return { hash, matches };
};
