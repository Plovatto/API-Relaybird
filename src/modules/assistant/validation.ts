import { findUrlSpans, stripUnsafeLinks } from './sanitize-links.js';

const NO_ANSWER_MARKER = /no_answer/i;
const CITATION_GROUP = /\[(\d+(?: *, *\d+){0,5})\](?!\()/g;
const GROUP_SEPARATOR = / *, */;
const SNIPPET_LENGTH = 200;
const HIGH_SURROGATE_START = 0xd800;
const HIGH_SURROGATE_END = 0xdbff;

export interface ValidationSource {
  ordinal: number;
  chunkId: string;
  documentId: string;
  title: string;
  sourceUrl: string | null;
  content: string;
  score: number;
}

export interface Citation {
  ordinal: number;
  chunkId: string;
  documentId: string;
  title: string;
  sourceUrl: string | null;
  snippet: string;
  score: number;
}

export type FallbackReason = 'no_answer' | 'no_citation' | 'invalid_citation';

export type ValidationResult =
  | { kind: 'answer'; text: string; citations: Citation[] }
  | { kind: 'fallback'; reason: FallbackReason };

const snippetOf = (content: string): string => {
  if (content.length <= SNIPPET_LENGTH) return content;
  const lastUnit = content.charCodeAt(SNIPPET_LENGTH - 1);
  const splitsPair = lastUnit >= HIGH_SURROGATE_START && lastUnit <= HIGH_SURROGATE_END;
  return content.slice(0, splitsPair ? SNIPPET_LENGTH - 1 : SNIPPET_LENGTH);
};

const collectAllowedUrls = (sources: readonly ValidationSource[]): Set<string> => {
  const allowed = new Set<string>();
  for (const source of sources) {
    if (source.sourceUrl !== null) allowed.add(source.sourceUrl);
    for (const span of findUrlSpans(source.content)) allowed.add(span.url);
  }
  return allowed;
};

const groupOrdinals = (group: string): number[] => group.split(GROUP_SEPARATOR).map(Number);

const citedOrdinals = (text: string): number[] =>
  Array.from(text.matchAll(CITATION_GROUP), (match) => groupOrdinals(match[1] ?? '')).flat();

const splitGroups = (text: string): string =>
  text.replace(CITATION_GROUP, (_marker, group: string) =>
    groupOrdinals(group)
      .map((ordinal) => `[${String(ordinal)}]`)
      .join(''),
  );

const toCitation = (source: ValidationSource): Citation => ({
  ordinal: source.ordinal,
  chunkId: source.chunkId,
  documentId: source.documentId,
  title: source.title,
  sourceUrl: source.sourceUrl,
  snippet: snippetOf(source.content),
  score: source.score,
});

export const validateAnswer = (
  text: string,
  sources: readonly ValidationSource[],
): ValidationResult => {
  if (NO_ANSWER_MARKER.test(text)) return { kind: 'fallback', reason: 'no_answer' };

  const cleaned = stripUnsafeLinks(text, collectAllowedUrls(sources)).trim();
  const ordinals = citedOrdinals(cleaned);
  if (ordinals.length === 0) return { kind: 'fallback', reason: 'no_citation' };

  const sourcesByOrdinal = new Map(sources.map((source) => [source.ordinal, source]));
  const citations: Citation[] = [];
  const seen = new Set<number>();
  for (const ordinal of ordinals) {
    const source = sourcesByOrdinal.get(ordinal);
    if (ordinal < 1 || ordinal > sources.length || !source) {
      return { kind: 'fallback', reason: 'invalid_citation' };
    }
    if (seen.has(ordinal)) continue;
    seen.add(ordinal);
    citations.push(toCitation(source));
  }
  return { kind: 'answer', text: splitGroups(cleaned), citations };
};
