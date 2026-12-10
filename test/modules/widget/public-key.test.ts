import { describe, expect, it } from 'vitest';
import { generatePublicKey, isPublicKey } from '../../../src/modules/widget/public-key.js';

describe('widget public key', () => {
  it('RF-WID-09 a key is pk_live_ followed by 24 base62 characters', () => {
    for (let index = 0; index < 50; index += 1) {
      expect(generatePublicKey()).toMatch(/^pk_live_[0-9A-Za-z]{24}$/);
    }
  });

  it('RF-WID-09 generated keys do not repeat', () => {
    const keys = new Set(Array.from({ length: 500 }, generatePublicKey));

    expect(keys.size).toBe(500);
  });

  it('RF-WID-09 isPublicKey accepts generated keys and refuses other shapes', () => {
    expect(isPublicKey(generatePublicKey())).toBe(true);
    for (const value of [
      '',
      'pk_live_',
      'pk_live_short',
      'pk_test_0123456789abcdefABCDEFgh',
      'pk_live_0123456789abcdefABCDEFg-',
      'pk_live_0123456789abcdefABCDEFghi',
    ]) {
      expect(isPublicKey(value)).toBe(false);
    }
  });
});
