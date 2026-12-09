import { eq } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import {
  assistantSettings,
  organizations,
  type AssistantSettings,
} from '../../database/schema/index.js';
import type { Locale } from '../../lib/app-error.js';
import type { AssistantSettingsResponse } from './assistant.model.js';

export interface StoredAssistantSettings {
  defaultLocale: Locale;
  row: AssistantSettings | null;
}

export const findAssistantSettings = async (
  db: Database,
  organizationId: string,
): Promise<StoredAssistantSettings | undefined> => {
  const [found] = await db
    .select({ defaultLocale: organizations.defaultLocale, row: assistantSettings })
    .from(organizations)
    .leftJoin(assistantSettings, eq(assistantSettings.organizationId, organizations.id))
    .where(eq(organizations.id, organizationId))
    .limit(1);
  return found;
};

export const upsertAssistantSettings = async (
  db: Database,
  organizationId: string,
  values: AssistantSettingsResponse,
  now: Date,
): Promise<void> => {
  await db
    .insert(assistantSettings)
    .values({ ...values, organizationId, createdAt: now, updatedAt: now })
    .onConflictDoUpdate({
      target: assistantSettings.organizationId,
      set: { ...values, updatedAt: now },
    });
};
