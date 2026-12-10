import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createLogger } from '../../src/config/logger.js';
import type { Database } from '../../src/database/client.js';
import {
  chunks,
  documents,
  memberships,
  organizations,
  recoveryCodes,
  users,
  widgetSettings,
} from '../../src/database/schema/index.js';
import { FakeLlmProvider } from '../../src/llm/fake-provider.js';
import type { PasswordHasher } from '../../src/lib/password.js';
import { MemoryStorage } from '../../src/storage/index.js';
import {
  DEMO_DEFAULT_SLUG,
  DEMO_OWNER_EMAIL,
  seedDemoOrganization,
  type SeedDeps,
} from '../../scripts/seed.js';
import { sharedDb } from '../fixtures/app.js';
import { createFastPasswordHasher } from '../helpers/fast-password-hasher.js';
import { buildOrganization } from '../helpers/identity-rows.js';
import { captureLines } from '../helpers/log-capture.js';
import { only } from '../helpers/rows.js';
import { createTestDb, PGLITE_TIMEOUT_MS } from '../helpers/test-db.js';

const SEED_TIMEOUT_MS = 60_000;

const recordingHasher = () => {
  const passwords: string[] = [];
  const inner = createFastPasswordHasher();
  const hasher: PasswordHasher = {
    hash: (password) => {
      passwords.push(password);
      return inner.hash(password);
    },
    verify: (password, stored) => inner.verify(password, stored),
    verifyDummy: (password) => inner.verifyDummy(password),
  };
  return { hasher, passwords };
};

const buildSeedDeps = (db: Database, overrides: Partial<SeedDeps> = {}): SeedDeps => ({
  db,
  storage: new MemoryStorage(),
  llm: new FakeLlmProvider(),
  logger: createLogger({ level: 'silent' }),
  passwordHasher: createFastPasswordHasher(),
  embedDailyLimit: 100_000,
  webOrigin: 'http://localhost:3000',
  ...overrides,
});

const widgetRow = async (db: Database, organizationId: string) =>
  only(
    await db.select().from(widgetSettings).where(eq(widgetSettings.organizationId, organizationId)),
  );

const organizationRows = (db: Database, slug: string) =>
  db.select().from(organizations).where(eq(organizations.slug, slug));

describe('demo organization seed', () => {
  it(
    'RF-AI-15 the seed creates the demo organization with six ready documents',
    async () => {
      const db = sharedDb();
      const result = await seedDemoOrganization(buildSeedDeps(db, { slug: 'demo-six-ready' }));

      expect(result.documents).toHaveLength(6);
      expect(result.documents.every(({ status }) => status === 'ready')).toBe(true);
      const rows = await db
        .select()
        .from(documents)
        .where(eq(documents.organizationId, result.organizationId));
      expect(rows.map(({ title }) => title).sort()).toEqual([
        'Catalog and prices',
        'Delivery and pickup',
        'Frequently asked questions',
        'Hours and contact',
        'Plant care guide',
        'Returns and exchanges',
      ]);
      const stored = await db
        .select({ id: chunks.id })
        .from(chunks)
        .where(eq(chunks.organizationId, result.organizationId));
      expect(stored.length).toBeGreaterThanOrEqual(6);
    },
    SEED_TIMEOUT_MS,
  );

  it(
    'RF-AI-15 the organization is flagged as demo, uses the configured slug and is owned by the seed user',
    async () => {
      const db = sharedDb();
      const { organizationId } = await seedDemoOrganization(
        buildSeedDeps(db, { slug: 'demo-flagged' }),
      );

      const organization = only(await organizationRows(db, 'demo-flagged'));
      expect(organization.id).toBe(organizationId);
      expect(organization.isDemo).toBe(true);
      expect(organization.name).toBe('Fernwood Plant Studio');
      const owner = only(await db.select().from(users).where(eq(users.email, DEMO_OWNER_EMAIL)));
      expect(owner.name).toBe('Fernwood Owner');
      const membership = only(
        await db.select().from(memberships).where(eq(memberships.organizationId, organizationId)),
      );
      expect(membership).toMatchObject({ userId: owner.id, role: 'owner' });
    },
    SEED_TIMEOUT_MS,
  );

  it(
    'RF-AI-15 the default slug is fernwood-plant-studio',
    async () => {
      const db = sharedDb();
      await seedDemoOrganization(buildSeedDeps(db));

      expect(only(await organizationRows(db, DEMO_DEFAULT_SLUG)).isDemo).toBe(true);
    },
    SEED_TIMEOUT_MS,
  );

  it(
    'RF-AI-15 running the seed twice keeps one organization and six documents',
    async () => {
      const db = sharedDb();
      const deps = buildSeedDeps(db, { slug: 'demo-twice' });
      const first = await seedDemoOrganization(deps);
      const second = await seedDemoOrganization(deps);

      expect(second.organizationId).toBe(first.organizationId);
      expect(await organizationRows(db, 'demo-twice')).toHaveLength(1);
      expect(second.documents).toHaveLength(6);
      expect(second.documents.map(({ id }) => id).sort()).toEqual(
        first.documents.map(({ id }) => id).sort(),
      );
    },
    SEED_TIMEOUT_MS,
  );

  it(
    'RF-AI-15 running the seed again restores the readable titles',
    async () => {
      const db = sharedDb();
      const deps = buildSeedDeps(db, { slug: 'demo-titles' });
      const first = await seedDemoOrganization(deps);
      const [firstId] = first.documents.map(({ id }) => id);
      if (firstId === undefined) throw new Error('no document seeded');
      await db.update(documents).set({ title: 'renamed.md' }).where(eq(documents.id, firstId));

      await seedDemoOrganization(deps);

      const rows = await db
        .select({ title: documents.title })
        .from(documents)
        .where(eq(documents.organizationId, first.organizationId));
      expect(rows.map(({ title }) => title)).not.toContain('renamed.md');
      expect(rows).toHaveLength(6);
    },
    SEED_TIMEOUT_MS,
  );

  it(
    'RF-AI-15 the seed refuses a slug that belongs to a regular organization',
    async () => {
      const db = sharedDb();
      await db.insert(organizations).values(buildOrganization({ slug: 'regular-shop' }));

      await expect(
        seedDemoOrganization(buildSeedDeps(db, { slug: 'regular-shop' })),
      ).rejects.toThrow('not the demo');
    },
    SEED_TIMEOUT_MS,
  );

  it(
    'SEG-01 the seed user gets a random password and no recovery codes',
    async () => {
      const first = recordingHasher();
      const firstDb = await createTestDb();
      const secondDb = await createTestDb();
      const second = recordingHasher();
      try {
        await seedDemoOrganization(buildSeedDeps(firstDb.db, { passwordHasher: first.hasher }));
        await seedDemoOrganization(buildSeedDeps(secondDb.db, { passwordHasher: second.hasher }));

        expect(first.passwords).toHaveLength(1);
        expect(first.passwords[0]?.length).toBeGreaterThanOrEqual(32);
        expect(first.passwords[0]).not.toBe(second.passwords[0]);
        expect(await firstDb.db.select().from(recoveryCodes)).toHaveLength(0);
      } finally {
        await firstDb.close();
        await secondDb.close();
      }
    },
    PGLITE_TIMEOUT_MS + SEED_TIMEOUT_MS,
  );

  it(
    'SEG-18 the seed logs carry ids and counts only',
    async () => {
      const recorder = recordingHasher();
      const lines = captureLines();
      await seedDemoOrganization(
        buildSeedDeps(sharedDb(), {
          slug: 'demo-logs',
          passwordHasher: recorder.hasher,
          logger: createLogger({ level: 'info', destination: lines.destination }),
        }),
      );

      const output = lines.raw();
      expect(output).toContain('demo organization seeded');
      expect(output).not.toContain(DEMO_OWNER_EMAIL);
      expect(output).not.toContain('Alder Street');
      for (const password of recorder.passwords) {
        expect(output).not.toContain(password);
      }
    },
    SEED_TIMEOUT_MS,
  );

  it(
    'RF-WID-08 the seed allows the WEB_ORIGIN host with test mode only for localhost',
    async () => {
      const db = sharedDb();
      const local = await seedDemoOrganization(
        buildSeedDeps(db, { slug: 'demo-widget-local', webOrigin: 'http://localhost:3000' }),
      );
      const remote = await seedDemoOrganization(
        buildSeedDeps(db, {
          slug: 'demo-widget-remote',
          webOrigin: 'https://relaybird.example.com',
        }),
      );

      expect(await widgetRow(db, local.organizationId)).toMatchObject({
        allowedDomains: ['localhost:3000'],
        testMode: true,
      });
      expect(await widgetRow(db, remote.organizationId)).toMatchObject({
        allowedDomains: ['relaybird.example.com'],
        testMode: false,
      });
    },
    SEED_TIMEOUT_MS * 2,
  );

  it(
    'RF-WID-08 a fixed widget public key is used',
    async () => {
      const db = sharedDb();
      const key = 'pk_live_fixedDemoKey0123456789';
      const result = await seedDemoOrganization(
        buildSeedDeps(db, { slug: 'demo-widget-fixed', widgetPublicKey: key }),
      );

      expect(result.widgetPublicKey).toBe(key);
      expect((await widgetRow(db, result.organizationId)).publicKey).toBe(key);
    },
    SEED_TIMEOUT_MS,
  );

  it(
    'RF-WID-08 running the seed twice keeps the same widget public key',
    async () => {
      const db = sharedDb();
      const deps = buildSeedDeps(db, { slug: 'demo-widget-twice' });
      const first = await seedDemoOrganization(deps);
      const second = await seedDemoOrganization(deps);

      expect(first.widgetPublicKey).toMatch(/^pk_live_[0-9A-Za-z]{24}$/);
      expect(second.widgetPublicKey).toBe(first.widgetPublicKey);
      expect((await widgetRow(db, first.organizationId)).publicKey).toBe(first.widgetPublicKey);
    },
    SEED_TIMEOUT_MS,
  );

  it(
    'SEG-18 the seed summary prints the widget public key and no secret',
    async () => {
      const recorder = recordingHasher();
      const lines = captureLines();
      const result = await seedDemoOrganization(
        buildSeedDeps(sharedDb(), {
          slug: 'demo-widget-summary',
          passwordHasher: recorder.hasher,
          logger: createLogger({ level: 'info', destination: lines.destination }),
        }),
      );

      const output = lines.raw();
      expect(output).toContain(result.widgetPublicKey);
      for (const password of recorder.passwords) {
        expect(output).not.toContain(password);
      }
    },
    SEED_TIMEOUT_MS,
  );
});
