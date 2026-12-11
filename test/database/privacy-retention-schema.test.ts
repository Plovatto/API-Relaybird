import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { afterEach, describe, expect, it } from 'vitest';
import { migrationsFolder } from '../../src/database/migrate.js';
import { auditEvents, AUDIT_EVENT_TYPES, organizations } from '../../src/database/schema/index.js';
import { buildAuditEvent } from '../helpers/audit-rows.js';
import { buildOrganization } from '../helpers/identity-rows.js';
import { createTestDb, PGLITE_TIMEOUT_MS } from '../helpers/test-db.js';

const closers: (() => Promise<void>)[] = [];

const migrationStatements = (file: string) =>
  readFileSync(join(migrationsFolder, file), 'utf8')
    .split('--> statement-breakpoint')
    .map((statement) => statement.trim())
    .filter((statement) => statement !== '');

const openDb = async () => {
  const testDb = await createTestDb();
  closers.push(testDb.close);
  return testDb;
};

const EXPECTED_INDEXES = [
  'conversations_organization_id_last_message_at_idx',
  'sessions_expires_at_idx',
  'sessions_revoked_at_idx',
  'audit_events_created_at_idx',
  'login_failures_created_at_idx',
  'jobs_updated_at_finished_idx',
  'stripe_events_processed_at_idx',
  'webhook_deliveries_created_at_settled_idx',
];

describe('privacy and retention schema on PGlite', { timeout: PGLITE_TIMEOUT_MS }, () => {
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((close) => close()));
  });

  it('PRIV-05 the migration applies after 0010 over existing rows and leaves them untouched', async () => {
    const client = new PGlite({ extensions: { vector } });
    closers.push(() => client.close());
    const files = readdirSync(migrationsFolder)
      .filter((file) => file.endsWith('.sql'))
      .sort();
    const retentionFile = files.indexOf('0011_privacy_retention.sql');
    expect(retentionFile).toBeGreaterThan(0);
    for (const file of files.slice(0, retentionFile)) {
      for (const statement of migrationStatements(file)) {
        await client.exec(statement);
      }
    }
    const organization = buildOrganization();
    const event = buildAuditEvent(organization.id, { type: 'auth.login' });
    await client.query(`INSERT INTO organizations (id, name, slug) VALUES ($1, $2, $3)`, [
      organization.id,
      organization.name,
      organization.slug,
    ]);
    await client.query(
      `INSERT INTO audit_events (id, organization_id, type, created_at) VALUES ($1, $2, $3, $4)`,
      [event.id, organization.id, event.type, event.createdAt],
    );

    for (const statement of migrationStatements(files[retentionFile] ?? '')) {
      await client.exec(statement);
    }

    const db = drizzle(client);
    expect(await db.select().from(auditEvents)).toMatchObject([
      { id: event.id, organizationId: organization.id, type: 'auth.login' },
    ]);
    expect(
      await db
        .select({ id: organizations.id })
        .from(organizations)
        .where(eq(organizations.id, organization.id)),
    ).toEqual([{ id: organization.id }]);
  });

  it('PRIV-05 creates every retention index', async () => {
    const { db } = await openDb();

    const result = await db.execute(sql`SELECT indexname FROM pg_indexes`);
    const names = result.rows.map((row) => row['indexname']);
    expect(names).toEqual(expect.arrayContaining(EXPECTED_INDEXES));
  });

  it('PRIV-05 the partial retention indexes carry their predicates', async () => {
    const { db } = await openDb();

    const result = await db.execute(
      sql`SELECT indexname, indexdef FROM pg_indexes WHERE indexname IN ('sessions_revoked_at_idx', 'jobs_updated_at_finished_idx', 'webhook_deliveries_created_at_settled_idx')`,
    );
    const definitions = Object.fromEntries(
      result.rows.map((row) => [String(row['indexname']), String(row['indexdef'])]),
    );
    expect(definitions['sessions_revoked_at_idx']).toContain('revoked_at IS NOT NULL');
    expect(definitions['jobs_updated_at_finished_idx']).toContain("'done'");
    expect(definitions['jobs_updated_at_finished_idx']).toContain("'failed'");
    expect(definitions['webhook_deliveries_created_at_settled_idx']).toContain("'pending'");
  });

  it('PRIV-04 the audit CHECK accepts conversation.deleted and org.deleted', async () => {
    const { db } = await openDb();
    const organization = buildOrganization();
    await db.insert(organizations).values(organization);

    for (const type of ['conversation.deleted', 'org.deleted'] as const) {
      expect(AUDIT_EVENT_TYPES).toContain(type);
      await expect(
        db.insert(auditEvents).values(buildAuditEvent(organization.id, { type })),
      ).resolves.toBeDefined();
    }
  });

  it('PRIV-04 the audit CHECK still rejects an unknown type', async () => {
    const { db } = await openDb();
    const organization = buildOrganization();
    await db.insert(organizations).values(organization);

    await expect(
      db.execute(
        sql`INSERT INTO audit_events (id, organization_id, type, created_at) VALUES (gen_random_uuid(), ${organization.id}, 'org.unknown', now())`,
      ),
    ).rejects.toThrow();
  });
});
