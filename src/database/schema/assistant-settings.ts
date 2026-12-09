import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  ASSISTANT_SETTINGS_LIMITS,
  ASSISTANT_TONES,
  type AssistantTone,
  type LocalizedText,
} from '../../config/assistant.js';
import { organizations } from './organizations.js';

const toneList = sql.raw(ASSISTANT_TONES.map((tone) => `'${tone}'`).join(', '));

export const assistantSettings = pgTable(
  'assistant_settings',
  {
    organizationId: uuid('organization_id')
      .primaryKey()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    tone: text('tone').$type<AssistantTone>().notNull(),
    welcome: jsonb('welcome').$type<LocalizedText>().notNull(),
    fallback: jsonb('fallback').$type<LocalizedText>().notNull(),
    similarityThreshold: numeric('similarity_threshold', {
      precision: 3,
      scale: 2,
      mode: 'number',
    }).notNull(),
    handoffEnabled: boolean('handoff_enabled').notNull(),
    extraInstructions: text('extra_instructions').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      'assistant_settings_name_check',
      sql`char_length(${table.name}) between 1 and ${sql.raw(String(ASSISTANT_SETTINGS_LIMITS.nameMaxLength))}`,
    ),
    check('assistant_settings_tone_check', sql`${table.tone} in (${toneList})`),
    check(
      'assistant_settings_similarity_threshold_check',
      sql`${table.similarityThreshold} between ${sql.raw(String(ASSISTANT_SETTINGS_LIMITS.thresholdMin))} and ${sql.raw(String(ASSISTANT_SETTINGS_LIMITS.thresholdMax))}`,
    ),
    check(
      'assistant_settings_extra_instructions_check',
      sql`char_length(${table.extraInstructions}) <= ${sql.raw(String(ASSISTANT_SETTINGS_LIMITS.extraInstructionsMaxLength))}`,
    ),
  ],
);

export type AssistantSettings = typeof assistantSettings.$inferSelect;
export type NewAssistantSettings = typeof assistantSettings.$inferInsert;
