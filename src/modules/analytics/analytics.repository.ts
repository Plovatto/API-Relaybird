import { sql, type SQL } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import { z } from '../../lib/zod.js';

export interface MetricsWindow {
  organizationId: string;
  timezone: string;
  now: Date;
  days: number;
}

const count = z.number().int();

const MetricsRowSchema = z.object({
  from_date: z.string(),
  to_date: z.string(),
  conversations: count,
  closed: count,
  ai_resolved: count,
  handed_off: count,
  claimed: count,
  median_claim_seconds: z.number().nullable(),
  replied: count,
  median_reply_seconds: z.number().nullable(),
  helpful: count,
  not_helpful: count,
});

const DayRowSchema = z.object({ day: z.string(), conversations: count });

export type MetricsRow = z.infer<typeof MetricsRowSchema>;

export interface DayCount {
  date: string;
  count: number;
}

const windowCtes = ({ timezone, now, days }: MetricsWindow): SQL => sql`
  local_now as (
    select (${now.toISOString()}::timestamptz at time zone ${timezone})::date as to_date
  ),
  bounds as (
    select
      to_date - ${days - 1}::int as from_date,
      to_date,
      (to_date - ${days - 1}::int)::timestamp at time zone ${timezone} as starts_at,
      (to_date + 1)::timestamp at time zone ${timezone} as ends_at
    from local_now
  )`;

const rowsOf = <T extends z.ZodType>(result: unknown, schema: T): z.infer<T>[] =>
  z.object({ rows: z.array(schema) }).parse(result).rows;

export const findConversationMetrics = async (
  db: Database,
  window: MetricsWindow,
): Promise<MetricsRow> => {
  const { organizationId } = window;
  const result: unknown = await db.execute(sql`
    with ${windowCtes(window)},
    cohort as (
      select c.id, c.status, c.first_handoff_at, c.first_assigned_at
      from conversations c
      cross join bounds b
      where c.organization_id = ${organizationId}
        and c.created_at >= b.starts_at
        and c.created_at < b.ends_at
    ),
    first_replies as (
      select c.first_assigned_at, min(m.created_at) as replied_at
      from cohort c
      join messages m on m.conversation_id = c.id
      where m.organization_id = ${organizationId}
        and c.first_assigned_at is not null
        and m.author_type = 'agent'
        and m.status = 'final'
        and not m.is_internal_note
        and m.created_at >= c.first_assigned_at
      group by c.id, c.first_assigned_at
    ),
    ratings as (
      select
        count(*) filter (where m.feedback = 'helpful')::int as helpful,
        count(*) filter (where m.feedback = 'not_helpful')::int as not_helpful
      from messages m
      join cohort c on c.id = m.conversation_id
      where m.organization_id = ${organizationId}
        and m.author_type = 'ai'
        and m.status = 'final'
    )
    select
      (select from_date::text from bounds) as from_date,
      (select to_date::text from bounds) as to_date,
      (select count(*) from cohort)::int as conversations,
      (select count(*) from cohort where status = 'closed')::int as closed,
      (select count(*) from cohort
        where status = 'closed' and first_handoff_at is null)::int as ai_resolved,
      (select count(*) from cohort where first_handoff_at is not null)::int as handed_off,
      (select count(*) from cohort
        where first_handoff_at is not null and first_assigned_at is not null)::int as claimed,
      (select percentile_cont(0.5) within group (
          order by extract(epoch from first_assigned_at - first_handoff_at)::float8
        )
        from cohort
        where first_handoff_at is not null and first_assigned_at is not null
      )::float8 as median_claim_seconds,
      (select count(*) from first_replies)::int as replied,
      (select percentile_cont(0.5) within group (
          order by extract(epoch from replied_at - first_assigned_at)::float8
        )
        from first_replies
      )::float8 as median_reply_seconds,
      (select helpful from ratings) as helpful,
      (select not_helpful from ratings) as not_helpful
  `);
  const [row] = rowsOf(result, MetricsRowSchema);
  if (!row) {
    throw new Error('the metrics query returned no row');
  }
  return row;
};

export const findConversationsByDay = async (
  db: Database,
  window: MetricsWindow,
): Promise<DayCount[]> => {
  const { organizationId, timezone, days } = window;
  const result: unknown = await db.execute(sql`
    with ${windowCtes(window)}
    select (b.from_date + g.i)::text as day, count(c.id)::int as conversations
    from bounds b
    cross join generate_series(0, ${days - 1}::int) as g(i)
    left join conversations c
      on c.organization_id = ${organizationId}
      and c.created_at >= b.starts_at
      and c.created_at < b.ends_at
      and (c.created_at at time zone ${timezone})::date = b.from_date + g.i
    group by g.i, b.from_date
    order by g.i
  `);
  return rowsOf(result, DayRowSchema).map((row) => ({ date: row.day, count: row.conversations }));
};
