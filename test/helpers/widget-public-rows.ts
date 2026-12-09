import { randomInt } from 'node:crypto';
import { WIDGET_PUBLIC_KEY } from '../../src/config/widget.js';
import type { Database } from '../../src/database/client.js';
import {
  assistantSettings,
  organizations,
  widgetSettings,
  type NewAssistantSettings,
  type NewOrganization,
  type NewWidgetSettings,
} from '../../src/database/schema/index.js';
import { buildAssistantSettings } from './assistant-rows.js';
import { buildOrganization } from './identity-rows.js';
import { buildWidgetSettings } from './widget-rows.js';

const BASE62 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

export const buildPublicKey = (): string =>
  `${WIDGET_PUBLIC_KEY.prefix}${Array.from({ length: WIDGET_PUBLIC_KEY.randomLength }, () =>
    BASE62.charAt(randomInt(BASE62.length)),
  ).join('')}`;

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
    await db.insert(assistantSettings).values(buildAssistantSettings(organizationRow.id, assistant));
  }
  return { organizationId: organizationRow.id, publicKey: widgetRow.publicKey };
};
