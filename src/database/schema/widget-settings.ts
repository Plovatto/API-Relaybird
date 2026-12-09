import { sql } from 'drizzle-orm';
import { boolean, check, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import {
  WIDGET_COLOR_PATTERN,
  WIDGET_DEFAULTS,
  WIDGET_LIMITS,
  WIDGET_POSITIONS,
  type WidgetPosition,
} from '../../config/widget.js';
import { organizations } from './organizations.js';
import { quoted } from './sql-lists.js';

export const widgetSettings = pgTable(
  'widget_settings',
  {
    organizationId: uuid('organization_id')
      .primaryKey()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    publicKey: text('public_key').notNull().unique(),
    color: text('color').notNull().default(WIDGET_DEFAULTS.color),
    position: text('position').$type<WidgetPosition>().notNull().default(WIDGET_DEFAULTS.position),
    launcherLabel: text('launcher_label'),
    allowedDomains: text('allowed_domains').array().notNull().default([]),
    testMode: boolean('test_mode').notNull().default(WIDGET_DEFAULTS.testMode),
    hideBadge: boolean('hide_badge').notNull().default(WIDGET_DEFAULTS.hideBadge),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      'widget_settings_color_check',
      sql`${table.color} ~ ${sql.raw(`'${WIDGET_COLOR_PATTERN}'`)}`,
    ),
    check(
      'widget_settings_position_check',
      sql`${table.position} in (${quoted(WIDGET_POSITIONS)})`,
    ),
    check(
      'widget_settings_launcher_label_check',
      sql`${table.launcherLabel} is null or char_length(${table.launcherLabel}) between 1 and ${sql.raw(String(WIDGET_LIMITS.launcherLabelMaxLength))}`,
    ),
  ],
);

export type WidgetSettings = typeof widgetSettings.$inferSelect;
export type NewWidgetSettings = typeof widgetSettings.$inferInsert;
