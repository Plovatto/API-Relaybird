import { VISITOR_TOKEN } from '../../src/config/widget.js';
import type { Database } from '../../src/database/client.js';
import {
  assistantSettings,
  organizations,
  visitors,
  widgetSettings,
  type NewAssistantSettings,
  type NewOrganization,
  type NewVisitor,
  type NewWidgetSettings,
} from '../../src/database/schema/index.js';
import { generateVisitorToken, hashToken } from '../../src/lib/tokens.js';
import { generatePublicKey } from '../../src/modules/widget/public-key.js';
import { buildAssistantSettings } from './assistant-rows.js';
import { buildOrganization } from './identity-rows.js';
import { buildVisitor, buildWidgetSettings } from './widget-rows.js';

export const buildPublicKey = generatePublicKey;

export interface PublicWidgetSeed {
  organization?: Partial<NewOrganization>;
  widget?: Partial<NewWidgetSettings>;
  assistant?: Partial<NewAssistantSettings>;
}

export const seedPublicWidget = async (
  db: Database,
  { organization, widget, assistant }: PublicWidgetSeed = {},
) => {
  const organizationRow = buildOrganization(organization);
  await db.insert(organizations).values(organizationRow);
  const widgetRow = buildWidgetSettings(organizationRow.id, {
    publicKey: buildPublicKey(),
    ...widget,
  });
  await db.insert(widgetSettings).values(widgetRow);
  if (assistant) {
    await db
      .insert(assistantSettings)
      .values(buildAssistantSettings(organizationRow.id, assistant));
  }
  return { organizationId: organizationRow.id, publicKey: widgetRow.publicKey };
};

export const addVisitorSession = async (
  db: Database,
  organizationId: string,
  now: Date,
  overrides: Partial<NewVisitor> = {},
) => {
  const token = generateVisitorToken();
  const row = buildVisitor(organizationId, {
    tokenHash: hashToken(token),
    locale: 'pt',
    firstSeenAt: now,
    lastSeenAt: now,
    expiresAt: new Date(now.getTime() + VISITOR_TOKEN.ttlMs),
    ...overrides,
  });
  await db.insert(visitors).values(row);
  return { token, row };
};

export const seedVisitorSession = async (
  db: Database,
  now: Date,
  overrides: Partial<NewVisitor> = {},
  seed: PublicWidgetSeed = {},
) => {
  const widget = await seedPublicWidget(db, seed);
  return { ...widget, ...(await addVisitorSession(db, widget.organizationId, now, overrides)) };
};
