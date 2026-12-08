import { describe, expect, it } from 'vitest';
import { decodeCursor, encodeCursor, PageQuerySchema, toPage } from '../../src/lib/pagination.js';

const cursor = {
  createdAt: new Date('2026-01-02T03:04:05.678Z'),
  id: '0190f1f2-0000-7000-8000-000000000001',
};

describe('pagination', () => {
  it('round-trips a cursor', () => {
    expect(decodeCursor(encodeCursor(cursor))).toEqual(cursor);
  });

  it('rejects malformed cursors', () => {
    const forged = Buffer.from('2026-01-02,not-a-uuid', 'utf8').toString('base64url');
    expect(decodeCursor('###')).toBeUndefined();
    expect(decodeCursor(forged)).toBeUndefined();
  });

  it('defaults the limit to 25 and rejects values above 100', () => {
    expect(PageQuerySchema.parse({}).limit).toBe(25);
    expect(PageQuerySchema.safeParse({ limit: '101' }).success).toBe(false);
    expect(PageQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
  });

  it('returns a next cursor only when more rows exist', () => {
    const rows = [1, 2, 3].map((n) => ({ ...cursor, n }));
    expect(toPage(rows, 3, (row) => row).nextCursor).toBeNull();
    const page = toPage(rows, 2, (row) => row);
    expect(page.items).toHaveLength(2);
    expect(page.nextCursor).toBe(encodeCursor(cursor));
  });
});
