import type { Locale } from './app-error.js';

const DEFAULT_LOCALE: Locale = 'en';

const toLocale = (tag: string): Locale | undefined => {
  const language = tag.toLowerCase().split('-')[0];
  if (language === 'pt') return 'pt';
  if (language === 'en') return 'en';
  return undefined;
};

export const resolveLocale = (acceptLanguage: string | undefined): Locale => {
  if (!acceptLanguage) return DEFAULT_LOCALE;
  let best: { locale: Locale; quality: number } | undefined;
  for (const entry of acceptLanguage.split(',')) {
    const [tag = '', ...params] = entry.split(';').map((part) => part.trim());
    const locale = toLocale(tag);
    if (!locale) continue;
    const qParam = params.find((param) => param.toLowerCase().startsWith('q='));
    const quality = qParam === undefined ? 1 : Number(qParam.slice(2));
    if (Number.isNaN(quality) || quality <= 0) continue;
    if (!best || quality > best.quality) best = { locale, quality };
  }
  return best?.locale ?? DEFAULT_LOCALE;
};
