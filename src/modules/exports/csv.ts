const BOM = '﻿';
const LINE_BREAK = '\r\n';
const FORMULA_PREFIXES = ['=', '+', '-', '@', '\t', '\r'];
const NEEDS_QUOTES = /[",\r\n]/;

export const neutralizeFormula = (value: string): string =>
  FORMULA_PREFIXES.some((prefix) => value.startsWith(prefix)) ? `'${value}` : value;

export const csvCell = (value: string | number | boolean | null | undefined): string => {
  if (value === null || value === undefined) return '';
  const text = neutralizeFormula(String(value));
  return NEEDS_QUOTES.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

export const csvRow = (cells: readonly (string | number | boolean | null | undefined)[]): string =>
  `${cells.map(csvCell).join(',')}${LINE_BREAK}`;

export const withBom = (body: string): string => `${BOM}${body}`;
