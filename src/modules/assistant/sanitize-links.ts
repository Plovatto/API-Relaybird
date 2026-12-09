const URL_START = /https?:\/\//gi;
const URL_TERMINATORS = '<>"\')]';
const TRAILING_PUNCTUATION = '.,;:!?';
const WHITESPACE = /\s/u;

export interface UrlSpan {
  start: number;
  end: number;
  url: string;
}

interface MarkdownLink {
  labelStart: number;
  labelEnd: number;
  end: number;
  url: string;
}

const isUrlTerminator = (character: string): boolean =>
  URL_TERMINATORS.includes(character) || WHITESPACE.test(character);

export const findUrlSpans = (text: string): UrlSpan[] => {
  const spans: UrlSpan[] = [];
  let scanned = 0;
  for (const match of text.matchAll(URL_START)) {
    const start = match.index;
    if (start < scanned) continue;
    const schemeEnd = start + match[0].length;
    let end = schemeEnd;
    while (end < text.length && !isUrlTerminator(text.charAt(end))) end += 1;
    while (end > schemeEnd && TRAILING_PUNCTUATION.includes(text.charAt(end - 1))) end -= 1;
    spans.push({ start, end, url: text.slice(start, end) });
    scanned = end;
  }
  return spans;
};

const createFinder = (text: string, character: string): ((from: number) => number) => {
  let found = -2;
  return (from) => {
    if (found !== -1 && found < from) found = text.indexOf(character, from);
    return found;
  };
};

const firstToken = (value: string): string => {
  const trimmed = value.trim();
  let end = 0;
  while (end < trimmed.length && !WHITESPACE.test(trimmed.charAt(end))) end += 1;
  return trimmed.slice(0, end);
};

const stripMarkdownLinks = (text: string, allowed: ReadonlySet<string>): string => {
  const findOpen = createFinder(text, '[');
  const findClose = createFinder(text, ']');
  const findParenthesis = createFinder(text, ')');

  const parseLink = (open: number): MarkdownLink | undefined => {
    const close = findClose(open + 1);
    if (close === -1) return undefined;
    const nextOpen = findOpen(open + 1);
    if (nextOpen !== -1 && nextOpen < close) return undefined;
    if (text.charAt(close + 1) !== '(') return undefined;
    const parenthesis = findParenthesis(close + 2);
    if (parenthesis === -1) return undefined;
    return {
      labelStart: open + 1,
      labelEnd: close,
      end: parenthesis + 1,
      url: firstToken(text.slice(close + 2, parenthesis)),
    };
  };

  const pieces: string[] = [];
  let literalStart = 0;
  let index = 0;
  while (index < text.length) {
    const open = text.charAt(index) === '!' ? index + 1 : index;
    if (text.charAt(open) !== '[') {
      index += 1;
      continue;
    }
    const link = parseLink(open);
    if (!link) {
      index = open + 1;
      continue;
    }
    pieces.push(text.slice(literalStart, index));
    pieces.push(
      allowed.has(link.url)
        ? text.slice(index, link.end)
        : text.slice(link.labelStart, link.labelEnd),
    );
    literalStart = link.end;
    index = link.end;
  }
  pieces.push(text.slice(literalStart));
  return pieces.join('');
};

const stripBareUrls = (text: string, allowed: ReadonlySet<string>): string => {
  const pieces: string[] = [];
  let cursor = 0;
  for (const span of findUrlSpans(text)) {
    if (allowed.has(span.url)) continue;
    pieces.push(text.slice(cursor, span.start));
    cursor = span.end;
  }
  pieces.push(text.slice(cursor));
  return pieces.join('');
};

export const stripUnsafeLinks = (text: string, allowed: ReadonlySet<string>): string =>
  stripBareUrls(stripMarkdownLinks(text, allowed), allowed);
