import { and, eq, isNull } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import { organizations, widgetSettings, type Plan } from '../../database/schema/index.js';
import type { Locale } from '../../lib/app-error.js';
import type { WidgetPosition } from '../../config/widget.js';

export interface PublicWidgetRecord {
  organizationId: string;
  organizationName: string;
  defaultLocale: Locale;
  plan: Plan;
  color: string;
  position: WidgetPosition;
  launcherLabel: string | null;
  allowedDomains: string[];
  testMode: boolean;
  hideBadge: boolean;
}

export const findPublicWidgetByKey = async (
  db: Database,
  publicKey: string,
): Promise<PublicWidgetRecord | undefined> => {
  const [row] = await db
    .select({
      organizationId: organizations.id,
      organizationName: organizations.name,
      defaultLocale: organizations.defaultLocale,
      plan: organizations.plan,
      color: widgetSettings.color,
      position: widgetSettings.position,
      launcherLabel: widgetSettings.launcherLabel,
      allowedDomains: widgetSettings.allowedDomains,
      testMode: widgetSettings.testMode,
      hideBadge: widgetSettings.hideBadge,
    })
    .from(widgetSettings)
    .innerJoin(organizations, eq(organizations.id, widgetSettings.organizationId))
    .where(and(eq(widgetSettings.publicKey, publicKey), isNull(organizations.deletedAt)))
    .limit(1);
  return row;
};
