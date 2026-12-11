import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseCsvRows } from '../../helpers/csv-rows.js';
import { csvCell, csvRow, neutralizeFormula, withBom } from '../../../src/modules/exports/csv.js';
import { periodBounds } from '../../../src/modules/exports/export-period.js';

const FORMULA_STARTS = ['=', '+', '-', '@', '\t', '\r'];

describe('csv writer', () => {
  it('RF-HUM-10 a cell starting with a formula character is prefixed with a quote', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...FORMULA_STARTS),
        fc.string({ unit: 'binary' }),
        (start, rest) => {
          const value = `${start}${rest}`;
          expect(neutralizeFormula(value)).toBe(`'${value}`);
          expect(csvCell(value).replaceAll('"', '').startsWith("'")).toBe(true);
        },
      ),
    );
  });

  it('RF-HUM-10 quotes, commas and line breaks round-trip through a CSV parser', () => {
    fc.assert(
      fc.property(
        fc.array(fc.array(fc.string({ unit: 'binary' }), { minLength: 3, maxLength: 3 }), {
          minLength: 1,
          maxLength: 5,
        }),
        (rows) => {
          const body = rows.map((cells) => csvRow(cells)).join('');
          const parsed = parseCsvRows(body);
          expect(parsed).toEqual(rows.map((cells) => cells.map(neutralizeFormula)));
        },
      ),
    );
  });

  it('RF-HUM-10 rows end with CRLF and the file starts with a UTF-8 BOM', () => {
    expect(csvRow(['a', 'b,c', null, true, 4])).toBe('a,"b,c",,true,4\r\n');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(withBom('x').charCodeAt(0)).toBe(0xfeff);
  });

  it('RF-HUM-10 plain text is left untouched', () => {
    expect(neutralizeFormula('hello - world')).toBe('hello - world');
    expect(csvCell('')).toBe('');
  });
});

describe('export period', () => {
  it('RF-HUM-10 period boundaries follow the organization time zone', () => {
    const saoPaulo = periodBounds('2026-06-10', '2026-06-10', 'America/Sao_Paulo');
    expect(saoPaulo.start.toISOString()).toBe('2026-06-10T03:00:00.000Z');
    expect(saoPaulo.end.toISOString()).toBe('2026-06-11T03:00:00.000Z');
    const tokyo = periodBounds('2026-06-10', '2026-06-12', 'Asia/Tokyo');
    expect(tokyo.start.toISOString()).toBe('2026-06-09T15:00:00.000Z');
    expect(tokyo.end.toISOString()).toBe('2026-06-12T15:00:00.000Z');
  });

  it('RF-HUM-10 a period crossing a daylight saving change keeps local midnight', () => {
    const newYork = periodBounds('2026-03-07', '2026-03-08', 'America/New_York');
    expect(newYork.start.toISOString()).toBe('2026-03-07T05:00:00.000Z');
    expect(newYork.end.toISOString()).toBe('2026-03-09T04:00:00.000Z');
  });

  it('RF-HUM-10 a day starts at the first instant that belongs to it when local midnight does not exist', () => {
    const before = periodBounds('2026-09-05', '2026-09-05', 'America/Santiago');
    expect(before.start.toISOString()).toBe('2026-09-05T04:00:00.000Z');
    expect(before.end.toISOString()).toBe('2026-09-06T04:00:00.000Z');
    const gapDay = periodBounds('2026-09-06', '2026-09-06', 'America/Santiago');
    expect(gapDay.start.toISOString()).toBe('2026-09-06T04:00:00.000Z');
    expect(gapDay.end.toISOString()).toBe('2026-09-07T03:00:00.000Z');
  });
});
