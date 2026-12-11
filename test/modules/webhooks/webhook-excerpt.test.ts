import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { toResponseExcerpt } from '../../../src/modules/webhooks/webhook-excerpt.js';

describe('toResponseExcerpt', () => {
  it('keeps short text unchanged', () => {
    expect(toResponseExcerpt('service unavailable', 1024)).toBe('service unavailable');
  });

  it('removes control characters', () => {
    expect(toResponseExcerpt(`a${String.fromCharCode(0, 9, 10, 27, 127)}b`, 1024)).toBe('ab');
  });

  it('never splits a multi-byte character', () => {
    expect(toResponseExcerpt('€€€', 7)).toBe('€€');
    expect(toResponseExcerpt('a😀', 4)).toBe('a');
  });

  it('RF-HOOK-02 the excerpt never exceeds the byte limit for any text', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary' }), fc.integer({ min: 0, max: 64 }), (text, max) => {
        const excerpt = toResponseExcerpt(text, max);
        return (
          Buffer.byteLength(excerpt) <= max &&
          text.replaceAll(/\p{Cc}/gu, '').startsWith(excerpt)
        );
      }),
    );
  });
});
