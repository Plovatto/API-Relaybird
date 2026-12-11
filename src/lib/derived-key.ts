import { hkdfSync } from 'node:crypto';

const DERIVED_KEY_BYTES = 32;

export const deriveKey = (encryptionKey: string, info: string): Buffer =>
  Buffer.from(
    hkdfSync('sha256', Buffer.from(encryptionKey, 'base64'), '', info, DERIVED_KEY_BYTES),
  );
