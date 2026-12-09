import { desc, isNotNull, max } from 'drizzle-orm';
import { WIDGET_LIMITS } from '../../config/widget.js';
import type { Database } from '../../database/client.js';
import { visitors, widgetSettings, type WidgetSettings } from '../../database/schema/index.js';
import { scoped } from '../../database/scoped.js';
import { generatePublicKey } from './public-key.js';
import type { WidgetInstallation, WidgetSettingsBody } from './widget-settings.model.js';

export const findWidgetSettings = async (
  db: Database,
  organizationId: string,
): Promise<WidgetSettings | undefined> => {
  const [row] = await scoped(db, organizationId).select(widgetSettings);
  return row;
};

export const insertDefaultWidgetSettings = async (
  db: Database,
  organizationId: string,
): Promise<void> => {
  await db
    .insert(widgetSettings)
    .values({ organizationId, publicKey: generatePublicKey() })
    .onConflictDoNothing({ target: widgetSettings.organizationId });
};

export const getOrCreateWidgetSettings = async (
  db: Database,
  organizationId: string,
): Promise<WidgetSettings | undefined> => {
  const existing = await findWidgetSettings(db, organizationId);
  if (existing) return existing;
  await insertDefaultWidgetSettings(db, organizationId);
  return findWidgetSettings(db, organizationId);
};

export const upsertWidgetSettings = async (
  db: Database,
  organizationId: string,
  values: Pick<WidgetSettings, 'publicKey' | 'allowedDomains' | 'testMode'>,
  now: Date,
): Promise<void> => {
  await db
    .insert(widgetSettings)
    .values({ organizationId, ...values })
    .onConflictDoUpdate({
      target: widgetSettings.organizationId,
      set: { ...values, updatedAt: now },
    });
};

export const updateWidgetSettings = async (
  db: Database,
  organizationId: string,
  values: WidgetSettingsBody,
  now: Date,
): Promise<WidgetSettings | undefined> => {
  const [row] = await scoped(db, organizationId).update(widgetSettings, {
    ...values,
    updatedAt: now,
  });
  return row;
};

export const replacePublicKey = async (
  db: Database,
  organizationId: string,
  now: Date,
): Promise<WidgetSettings | undefined> => {
  const [row] = await scoped(db, organizationId).update(widgetSettings, {
    publicKey: generatePublicKey(),
    updatedAt: now,
  });
  return row;
};

export const listInstallations = async (
  db: Database,
  organizationId: string,
): Promise<WidgetInstallation[]> => {
  const lastSeenAt = max(visitors.lastSeenAt);
  const rows = await db
    .select({ origin: visitors.lastOrigin, lastSeenAt })
    .from(visitors)
    .where(scoped(db, organizationId).within(visitors, isNotNull(visitors.lastOrigin)))
    .groupBy(visitors.lastOrigin)
    .orderBy(desc(lastSeenAt), visitors.lastOrigin)
    .limit(WIDGET_LIMITS.installationsMaxItems);
  return rows.flatMap(({ origin, lastSeenAt: seenAt }) =>
    origin === null || seenAt === null ? [] : [{ origin, lastSeenAt: seenAt.toISOString() }],
  );
};
