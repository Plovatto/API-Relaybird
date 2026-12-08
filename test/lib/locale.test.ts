import { describe, expect, it } from 'vitest';
import { resolveLocale } from '../../src/lib/locale.js';

describe('resolveLocale', () => {
  it('prefers the language with the highest q-value', () => {
    expect(resolveLocale('en;q=0.5, pt;q=0.9')).toBe('pt');
    expect(resolveLocale('pt;q=0.3, en;q=0.8')).toBe('en');
  });

  it('maps regional pt tags to pt', () => {
    expect(resolveLocale('pt-BR')).toBe('pt');
    expect(resolveLocale('en-US,en;q=0.9')).toBe('en');
  });

  it('defaults to en when the header is missing', () => {
    expect(resolveLocale(undefined)).toBe('en');
    expect(resolveLocale('')).toBe('en');
  });

  it('defaults to en when no supported language is requested', () => {
    expect(resolveLocale('fr')).toBe('en');
    expect(resolveLocale('fr, de;q=0.8, *;q=0.1')).toBe('en');
  });

  it('ignores languages with q=0', () => {
    expect(resolveLocale('pt;q=0, fr')).toBe('en');
  });
});
