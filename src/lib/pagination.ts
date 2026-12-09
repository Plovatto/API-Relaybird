import { z } from './zod.js';

export const DEFAULT_PAGE_SIZE = 25;
export const MAX_PAGE_SIZE = 100;

export interface PageCursor {
  createdAt: Date;
  id: string;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export const encodeCursor = ({ createdAt, id }: PageCursor): string =>
  Buffer.from(`${createdAt.toISOString()},${id}`, 'utf8').toString('base64url');

export const decodeCursor = (value: string): PageCursor | undefined => {
  const [createdAt, id, ...rest] = Buffer.from(value, 'base64url').toString('utf8').split(',');
  if (createdAt === undefined || id === undefined || rest.length > 0) return undefined;
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime()) || date.toISOString() !== createdAt) return undefined;
  if (!z.uuid().safeParse(id).success) return undefined;
  return { createdAt: date, id };
};

export const encodePositionCursor = (position: number): string =>
  Buffer.from(String(position), 'utf8').toString('base64url');

export const decodePositionCursor = (value: string): number | undefined => {
  const text = Buffer.from(value, 'base64url').toString('utf8');
  const position = Number(text);
  return Number.isSafeInteger(position) && position >= 0 && String(position) === text
    ? position
    : undefined;
};

const pageLimitSchema = z.coerce
  .number()
  .int()
  .min(1)
  .max(MAX_PAGE_SIZE)
  .default(DEFAULT_PAGE_SIZE);

export const PositionPageQuerySchema = z.object({
  limit: pageLimitSchema,
  cursor: z
    .string()
    .max(200)
    .refine((value) => decodePositionCursor(value) !== undefined, 'invalid cursor')
    .optional(),
});

export const PageQuerySchema = z.object({
  limit: pageLimitSchema,
  cursor: z
    .string()
    .max(200)
    .refine((value) => decodeCursor(value) !== undefined, 'invalid cursor')
    .optional(),
});

export const pageResponseSchema = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), nextCursor: z.string().nullable() });

export const toPage = <T>(
  rows: readonly T[],
  limit: number,
  cursorOf: (row: T) => PageCursor,
): Page<T> => {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return {
    items,
    nextCursor: rows.length > limit && last !== undefined ? encodeCursor(cursorOf(last)) : null,
  };
};
