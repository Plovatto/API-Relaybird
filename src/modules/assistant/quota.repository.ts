import { eq, sql } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import { organizations, usageCounters, type Plan } from '../../database/schema/index.js';
import { scoped } from '../../database/scoped.js';

export interface UsageTotals {
  aiMessages: number;
  tokensIn: number;
  tokensOut: number;
}

export const findOrganizationPlan = async (
  db: Database,
  organizationId: string,
): Promise<Plan | undefined> => {
  const [row] = await db
    .select({ plan: organizations.plan })
    .from(organizations)
    .where(eq(organizations.id, organizationId));
  return row?.plan;
};

export const reserveMessage = async (
  db: Database,
  organizationId: string,
  period: string,
  limit: number,
): Promise<boolean> => {
  if (limit < 1) {
    return false;
  }
  const rows = await db
    .insert(usageCounters)
    .values({ organizationId, period, aiMessages: 1 })
    .onConflictDoUpdate({
      target: [usageCounters.organizationId, usageCounters.period],
      set: { aiMessages: sql`${usageCounters.aiMessages} + 1` },
      setWhere: sql`${usageCounters.aiMessages} + 1 <= ${limit}`,
    })
    .returning({ aiMessages: usageCounters.aiMessages });
  return rows.length > 0;
};

export const releaseMessage = async (
  db: Database,
  organizationId: string,
  period: string,
): Promise<void> => {
  await db
    .update(usageCounters)
    .set({ aiMessages: sql`greatest(${usageCounters.aiMessages} - 1, 0)` })
    .where(scoped(db, organizationId).within(usageCounters, eq(usageCounters.period, period)));
};

export const accumulateTokens = async (
  db: Database,
  organizationId: string,
  period: string,
  tokensIn: number,
  tokensOut: number,
): Promise<void> => {
  await db
    .insert(usageCounters)
    .values({ organizationId, period, tokensIn, tokensOut })
    .onConflictDoUpdate({
      target: [usageCounters.organizationId, usageCounters.period],
      set: {
        tokensIn: sql`${usageCounters.tokensIn} + ${tokensIn}`,
        tokensOut: sql`${usageCounters.tokensOut} + ${tokensOut}`,
      },
    });
};

export const findUsage = async (
  db: Database,
  organizationId: string,
  period: string,
): Promise<UsageTotals> => {
  const [row] = await scoped(db, organizationId).select(
    usageCounters,
    eq(usageCounters.period, period),
  );
  return {
    aiMessages: row?.aiMessages ?? 0,
    tokensIn: row?.tokensIn ?? 0,
    tokensOut: row?.tokensOut ?? 0,
  };
};
