import { describe, expect, it } from 'vitest';
import {
  createWebhookSecretBox,
  generateWebhookSecret,
} from '../../../src/modules/webhooks/webhook-secret.js';

const keyA = Buffer.alloc(32, 1).toString('base64');
const keyB = Buffer.alloc(32, 2).toString('base64');
const endpointId = '0190a5b2-7c3d-7e11-9a44-3f1c2b5d6e70';
const otherEndpointId = '0190a5b2-7c3d-7e11-9a44-3f1c2b5d6e71';

describe('webhook secret generation', () => {
  it('RF-HOOK-01 the secret has the whsec_ prefix and 32 bytes of entropy', () => {
    const secret = generateWebhookSecret();
    expect(secret.startsWith('whsec_')).toBe(true);
    expect(Buffer.from(secret.slice('whsec_'.length), 'base64url')).toHaveLength(32);
  });

  it('RF-HOOK-01 two generated secrets differ', () => {
    expect(generateWebhookSecret()).not.toBe(generateWebhookSecret());
  });
});

describe('webhook secret box', () => {
  it('SEG-17 a sealed secret opens with the same key and endpoint id', () => {
    const box = createWebhookSecretBox(keyA);
    const secret = generateWebhookSecret();
    expect(box.open(box.seal(secret, endpointId), endpointId)).toBe(secret);
  });

  it('SEG-17 a sealed secret opens only with the same key and endpoint id', () => {
    const secret = generateWebhookSecret();
    const sealed = createWebhookSecretBox(keyA).seal(secret, endpointId);
    expect(() => createWebhookSecretBox(keyB).open(sealed, endpointId)).toThrow();
    expect(() => createWebhookSecretBox(keyA).open(sealed, otherEndpointId)).toThrow();
  });

  it('SEG-17 the sealed value is v1.<iv>.<tag>.<ciphertext> and hides the secret', () => {
    const secret = generateWebhookSecret();
    const sealed = createWebhookSecretBox(keyA).seal(secret, endpointId);
    const parts = sealed.split('.');
    expect(parts).toHaveLength(4);
    expect(parts[0]).toBe('v1');
    expect(Buffer.from(parts[1] ?? '', 'base64url')).toHaveLength(12);
    expect(Buffer.from(parts[2] ?? '', 'base64url')).toHaveLength(16);
    expect(sealed).not.toContain(secret);
  });

  it('SEG-17 a tampered ciphertext throws', () => {
    const box = createWebhookSecretBox(keyA);
    const [version, iv, tag, ciphertext] = box.seal(generateWebhookSecret(), endpointId).split('.');
    const flipped = Buffer.from(ciphertext ?? '', 'base64url');
    flipped[0] = (flipped[0] ?? 0) ^ 1;
    const tampered = [version, iv, tag, flipped.toString('base64url')].join('.');
    expect(() => box.open(tampered, endpointId)).toThrow();
  });

  it('SEG-17 a tampered tag throws', () => {
    const box = createWebhookSecretBox(keyA);
    const [version, iv, tag, ciphertext] = box.seal(generateWebhookSecret(), endpointId).split('.');
    const flipped = Buffer.from(tag ?? '', 'base64url');
    flipped[0] = (flipped[0] ?? 0) ^ 1;
    const tampered = [version, iv, flipped.toString('base64url'), ciphertext].join('.');
    expect(() => box.open(tampered, endpointId)).toThrow();
  });

  it('SEG-17 a truncated 4-byte GCM tag throws', () => {
    const box = createWebhookSecretBox(keyA);
    const [version, iv, tag, ciphertext] = box.seal(generateWebhookSecret(), endpointId).split('.');
    const truncated = Buffer.from(tag ?? '', 'base64url').subarray(0, 4);
    const tampered = [version, iv, truncated.toString('base64url'), ciphertext].join('.');
    expect(truncated).toHaveLength(4);
    expect(() => box.open(tampered, endpointId)).toThrow();
  });

  it('SEG-17 a malformed or unknown-version value throws', () => {
    const box = createWebhookSecretBox(keyA);
    expect(() => box.open('', endpointId)).toThrow();
    expect(() => box.open('v1.a.b', endpointId)).toThrow();
    expect(() => box.open('v2.a.b.c', endpointId)).toThrow();
  });

  it('SEG-17 two seals of one secret differ because the IV is random', () => {
    const box = createWebhookSecretBox(keyA);
    const secret = generateWebhookSecret();
    expect(box.seal(secret, endpointId)).not.toBe(box.seal(secret, endpointId));
  });
});
