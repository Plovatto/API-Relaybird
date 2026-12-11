import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { afterEach, describe, expect, it } from 'vitest';
import { migrationsFolder } from '../../src/database/migrate.js';
import { scoped } from '../../src/database/scoped.js';
import {
  auditEvents,
  exports,
  memberships,
  organizations,
  users,
} from '../../src/database/schema/index.js';
import { buildAuditEvent } from '../helpers/audit-rows.js';
import { buildExport } from '../helpers/export-rows.js';
import { buildMembership, buildOrganization, buildUser } from '../helpers/identity-rows.js';
import { createTestDb, PGLITE_TIMEOUT_MS } from '../helpers/test-db.js';

const closers: (() => Promise<void>)[] = [];

const openDb = async () => {
  const testDb = await createTestDb();
  closers.push(testDb.close);
  const [orgA, orgB] = [buildOrganization(), buildOrganization()];
  await testDb.db.insert(organizations).values([orgA, orgB]);
  return { db: testDb.db, orgA, orgB };
};

type Db = Awaited<ReturnType<typeof openDb>>['db'];

const seedUsers = async (db: Db) => {
  const rows = [buildUser(), buildUser(), buildUser()] as const;
  await db.insert(users).values([...rows]);
  return rows;
};

const migrationStatements = (file: string) =>
  readFileSync(join(migrationsFolder, file), 'utf8')
    .split('--> statement-breakpoint')
    .map((statement) => statement.trim())
    .filter((statement) => statement !== '');

describe('human handoff schema on PGlite', { timeout: PGLITE_TIMEOUT_MS }, () => {
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((close) => close()));
  });

  it('RF-HUM-03 the migration applies after 0008 over existing rows and sets the defaults', async () => {
    const client = new PGlite({ extensions: { vector } });
    closers.push(() => client.close());
    const files = readdirSync(migrationsFolder)
      .filter((file) => file.endsWith('.sql'))
      .sort();
    const handoffFile = files.indexOf('0009_human_handoff_schema.sql');
    for (const file of files.slice(0, handoffFile)) {
      for (const statement of migrationStatements(file)) {
        await client.exec(statement);
      }
    }
    const organization = buildOrganization();
    const user = buildUser();
    const membership = buildMembership(organization.id, user.id, 'owner');
    await client.query(`INSERT INTO organizations (id, name, slug) VALUES ($1, $2, $3)`, [
      organization.id,
      organization.name,
      organization.slug,
    ]);
    await client.query(
      `INSERT INTO users (id, email, name, password_hash) VALUES ($1, $2, $3, $4)`,
      [user.id, user.email, user.name, user.passwordHash],
    );
    await client.query(
      `INSERT INTO memberships (id, organization_id, user_id, role) VALUES ($1, $2, $3, $4)`,
      [membership.id, organization.id, user.id, 'owner'],
    );

    for (const file of files.slice(handoffFile)) {
      for (const statement of migrationStatements(file)) {
        await client.exec(statement);
      }
    }

    const db = drizzle(client);
    const [member] = await db.select().from(memberships).where(eq(memberships.id, membership.id));
    const [account] = await db.select().from(users).where(eq(users.id, user.id));
    expect(member).toMatchObject({ presence: 'online', displayName: null, lastSeenAt: null });
    expect(account).toMatchObject({ isDemo: false });
  });

  it('RF-HUM-03 the display name CHECK accepts 40 characters and rejects 0 and 41', async () => {
    const { db, orgA } = await openDb();
    const [owner, second, third] = await seedUsers(db);

    await expect(
      db
        .insert(memberships)
        .values({ ...buildMembership(orgA.id, owner.id, 'owner'), displayName: 'a'.repeat(40) }),
    ).resolves.toBeDefined();
    await expect(
      db
        .insert(memberships)
        .values({ ...buildMembership(orgA.id, second.id, 'agent'), displayName: '' }),
    ).rejects.toThrow();
    await expect(
      db
        .insert(memberships)
        .values({ ...buildMembership(orgA.id, third.id, 'agent'), displayName: 'a'.repeat(41) }),
    ).rejects.toThrow();
  });

  it('RF-HUM-07 the presence CHECK accepts online and away and rejects offline', async () => {
    const { db, orgA } = await openDb();
    const [owner, second, third] = await seedUsers(db);

    await expect(
      db
        .insert(memberships)
        .values({ ...buildMembership(orgA.id, owner.id, 'owner'), presence: 'away' }),
    ).resolves.toBeDefined();
    await expect(
      db.insert(memberships).values(buildMembership(orgA.id, second.id, 'agent')),
    ).resolves.toBeDefined();
    await expect(
      db
        .insert(memberships)
        .values({ ...buildMembership(orgA.id, third.id, 'agent'), presence: 'offline' as 'away' }),
    ).rejects.toThrow();
  });

  it('RF-HUM-10 the exports CHECKs reject a bad kind, status, error code and period', async () => {
    const { db, orgA } = await openDb();

    await expect(db.insert(exports).values(buildExport(orgA.id))).resolves.toBeDefined();
    await expect(
      db
        .insert(exports)
        .values(buildExport(orgA.id, { periodFrom: '2026-05-10', periodTo: '2026-05-10' })),
    ).resolves.toBeDefined();
    await expect(
      db.insert(exports).values(buildExport(orgA.id, { kind: 'messages' as 'conversations' })),
    ).rejects.toThrow();
    await expect(
      db.insert(exports).values(buildExport(orgA.id, { status: 'done' as 'ready' })),
    ).rejects.toThrow();
    await expect(
      db
        .insert(exports)
        .values(buildExport(orgA.id, { errorCode: 'OTHER' as 'PROCESSING_FAILED' })),
    ).rejects.toThrow();
    await expect(
      db
        .insert(exports)
        .values(buildExport(orgA.id, { periodFrom: '2026-05-10', periodTo: '2026-05-09' })),
    ).rejects.toThrow();
  });

  it('RF-HUM-10 an export accepts every status and both error codes', async () => {
    const { db, orgA } = await openDb();

    await expect(
      db
        .insert(exports)
        .values([
          buildExport(orgA.id, { status: 'running' }),
          buildExport(orgA.id, { status: 'ready', sizeBytes: 1024, rowCount: 3 }),
          buildExport(orgA.id, { status: 'failed', errorCode: 'EXPORT_TOO_LARGE' }),
          buildExport(orgA.id, { status: 'failed', errorCode: 'PROCESSING_FAILED' }),
        ]),
    ).resolves.toBeDefined();
  });

  it('RN-01 scoped selects on exports never return another organization rows', async () => {
    const { db, orgA, orgB } = await openDb();
    await db.insert(exports).values([buildExport(orgA.id), buildExport(orgB.id)]);

    const rows = await scoped(db, orgA.id).select(exports);

    expect(rows.map((row) => row.organizationId)).toEqual([orgA.id]);
  });

  it('RF-ORG-10 organization purge cascades exports', async () => {
    const { db, orgA, orgB } = await openDb();
    await db.insert(exports).values([buildExport(orgA.id), buildExport(orgB.id)]);

    await db.delete(organizations).where(eq(organizations.id, orgA.id));

    const remaining = await db.select().from(exports);
    expect(remaining.map((row) => row.organizationId)).toEqual([orgB.id]);
  });

  it('RF-HUM-10 deleting the requesting membership keeps the export with requested_by null', async () => {
    const { db, orgA } = await openDb();
    const user = buildUser();
    const membership = buildMembership(orgA.id, user.id, 'owner');
    await db.insert(users).values(user);
    await db.insert(memberships).values(membership);
    const row = buildExport(orgA.id, { requestedBy: membership.id });
    await db.insert(exports).values(row);

    await db.delete(memberships).where(eq(memberships.id, membership.id));

    const [kept] = await db.select().from(exports).where(eq(exports.id, row.id));
    expect(kept).toMatchObject({ requestedBy: null });
  });

  it('RF-HUM-10 the audit CHECK accepts conversations.exported', async () => {
    const { db, orgA } = await openDb();

    await expect(
      db.insert(auditEvents).values(buildAuditEvent(orgA.id, { type: 'conversations.exported' })),
    ).resolves.toBeDefined();
  });

  it('RF-HUM-03 the conversation indexes exist with their predicates', async () => {
    const { db } = await openDb();

    const result = await db.execute(
      sql`SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'conversations'`,
    );

    const definitions = new Map(
      result.rows.map((row) => [String(row['indexname']), String(row['indexdef'])]),
    );
    expect(definitions.get('conversations_assigned_to_idx')).toContain("status = 'assigned'");
    expect(definitions.get('conversations_status_last_message_at_open_idx')).toContain(
      "status <> 'closed'",
    );
    expect(definitions.get('conversations_organization_id_created_at_idx')).toBeDefined();
  });
});
