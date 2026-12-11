import { parse } from 'csv-parse/sync';

export const parseCsvRows = (text: string): string[][] => parse(text);
