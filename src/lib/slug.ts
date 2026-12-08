import { randomInt } from 'node:crypto';

export const SLUG_MAX_LENGTH = 48;
export const SLUG_FALLBACK = 'org';
export const SLUG_SUFFIX_LENGTH = 6;
export const SLUG_MAX_RETRIES = 5;

const SLUG_HEAD_MAX_LENGTH = SLUG_MAX_LENGTH - SLUG_SUFFIX_LENGTH - 1;

const COMBINING_MARKS = /[\u0300-\u036f]/g;
const NON_ALPHANUMERIC = /[^a-z0-9]+/g;
const EDGE_HYPHENS = /^-+|-+$/g;
const TRAILING_HYPHENS = /-+$/;

export const slugify = (name: string): string => {
  const slug = name
    .normalize('NFKD')
    .replace(COMBINING_MARKS, '')
    .toLowerCase()
    .replace(NON_ALPHANUMERIC, '-')
    .replace(EDGE_HYPHENS, '')
    .slice(0, SLUG_MAX_LENGTH)
    .replace(TRAILING_HYPHENS, '');
  return slug === '' ? SLUG_FALLBACK : slug;
};

const randomSuffix = (): string =>
  Array.from({ length: SLUG_SUFFIX_LENGTH }, () => randomInt(36).toString(36)).join('');

export const withRandomSuffix = (slug: string): string => {
  const head = slug.slice(0, SLUG_HEAD_MAX_LENGTH).replace(TRAILING_HYPHENS, '');
  return `${head}-${randomSuffix()}`;
};

export const insertWithUniqueSlug = async <T>(
  name: string,
  insert: (slug: string) => Promise<T | undefined>,
): Promise<T> => {
  const base = slugify(name);
  for (let attempt = 0; attempt <= SLUG_MAX_RETRIES; attempt += 1) {
    const created = await insert(attempt === 0 ? base : withRandomSuffix(base));
    if (created !== undefined) return created;
  }
  throw new Error('could not find a free slug');
};
