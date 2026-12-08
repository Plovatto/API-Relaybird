import { describe, expect, it } from 'vitest';
import { slugify, withRandomSuffix } from '../../src/lib/slug.js';

describe('slug', () => {
  it('slugify removes diacritics, lowercases and collapses non-alphanumerics', () => {
    expect(slugify('  Ação & Cia. Ltda!  ')).toBe('acao-cia-ltda');
  });

  it('slugify falls back to org when nothing usable remains', () => {
    expect(slugify('!!! ???')).toBe('org');
  });

  it('slugify keeps at most 48 characters without a trailing hyphen', () => {
    const slug = slugify(`${'a'.repeat(47)} bbb`);

    expect(slug).toHaveLength(47);
    expect(slugify('a'.repeat(60))).toHaveLength(48);
  });

  it('withRandomSuffix appends a hyphen and 6 base36 characters within 48 characters', () => {
    const slug = withRandomSuffix('a'.repeat(48));

    expect(slug).toMatch(/^a+-[a-z0-9]{6}$/);
    expect(slug.length).toBeLessThanOrEqual(48);
  });
});
