import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { WEBHOOK_SECRET } from '../../config/webhooks.js';
import { deriveKey } from '../../lib/derived-key.js';

const CIPHER = 'aes-256-gcm';
const ENCODING = 'base64url';
const SEAL_PARTS = 4;

export interface WebhookSecretBox {
  seal(secret: string, endpointId: string): string;
  open(sealed: string, endpointId: string): string;
}

export const generateWebhookSecret = (): string =>
  `${WEBHOOK_SECRET.prefix}${randomBytes(WEBHOOK_SECRET.randomBytes).toString(ENCODING)}`;

export const createWebhookSecretBox = (encryptionKey: string): WebhookSecretBox => {
  const key = deriveKey(encryptionKey, WEBHOOK_SECRET.hkdfInfo);

  const seal = (secret: string, endpointId: string): string => {
    const iv = randomBytes(WEBHOOK_SECRET.ivBytes);
    const cipher = createCipheriv(CIPHER, key, iv, { authTagLength: WEBHOOK_SECRET.tagBytes });
    cipher.setAAD(Buffer.from(endpointId));
    const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
    return [
      WEBHOOK_SECRET.sealVersion,
      iv.toString(ENCODING),
      cipher.getAuthTag().toString(ENCODING),
      ciphertext.toString(ENCODING),
    ].join('.');
  };

  const open = (sealed: string, endpointId: string): string => {
    const parts = sealed.split('.');
    const [version, iv, tag, ciphertext] = parts;
    if (
      parts.length !== SEAL_PARTS ||
      version !== WEBHOOK_SECRET.sealVersion ||
      iv === undefined ||
      tag === undefined ||
      ciphertext === undefined
    ) {
      throw new Error('Malformed sealed webhook secret');
    }
    const decipher = createDecipheriv(CIPHER, key, Buffer.from(iv, ENCODING), {
      authTagLength: WEBHOOK_SECRET.tagBytes,
    });
    decipher.setAAD(Buffer.from(endpointId));
    decipher.setAuthTag(Buffer.from(tag, ENCODING));
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertext, ENCODING)),
      decipher.final(),
    ]).toString('utf8');
  };

  return { seal, open };
};
