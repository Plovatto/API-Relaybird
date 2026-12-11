import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { Logger } from 'pino';
import { v7 as uuidv7 } from 'uuid';
import { DEMO_ACCOUNT_EMAIL } from '../src/config/demo.js';
import { parseEnv } from '../src/config/env.js';
import { createLogger } from '../src/config/logger.js';
import { createDatabase, createPool, type Database } from '../src/database/client.js';
import { runMigrations } from '../src/database/migrate.js';
import type { DocumentStatus, Organization, User } from '../src/database/schema/index.js';
import { Worker } from '../src/jobs/index.js';
import { registerJobHandlers } from '../src/jobs/register-handlers.js';
import { AppError } from '../src/lib/app-error.js';
import { systemClock, type Clock } from '../src/lib/clock.js';
import { isMainModule } from '../src/lib/main-module.js';
import { createPasswordHasher, type PasswordHasher } from '../src/lib/password.js';
import { safeFetchPage } from '../src/lib/safe-fetch.js';
import { createLlmProvider } from '../src/llm/factory.js';
import type { LlmProvider } from '../src/llm/types.js';
import { createAuditService } from '../src/modules/audit/index.js';
import { findActiveUserByEmail, insertUser } from '../src/modules/auth/auth.repository.js';
import { createDocumentsService } from '../src/modules/documents/documents.service.js';
import {
  createInlineExtractor,
  type TextExtractor,
} from '../src/modules/documents/extraction/text-extractor.js';
import { ensureDemoAccount } from '../src/modules/demo/demo-account.js';
import { countConversations } from '../src/modules/demo/sample-conversations.repository.js';
import { insertSampleConversations } from '../src/modules/demo/sample-conversations.js';
import {
  findOrganizationBySlug,
  insertMembership,
  insertOrganization,
} from '../src/modules/organizations/organizations.repository.js';
import {
  WIDGET_LOCAL_HOSTS,
  normalizeAllowedDomains,
} from '../src/modules/widget/domain-entries.js';
import { generatePublicKey } from '../src/modules/widget/public-key.js';
import {
  findWidgetSettings,
  upsertWidgetSettings,
} from '../src/modules/widget/widget-settings.repository.js';
import { noopRealtimeHub } from '../src/sockets/realtime-hub.js';
import { createStorage, type ObjectStorage } from '../src/storage/index.js';

export const DEMO_ORGANIZATION_NAME = 'Fernwood Plant Studio';
export const DEMO_DEFAULT_SLUG = 'fernwood-plant-studio';
export const DEMO_OWNER_EMAIL = 'demo-owner@relaybird.dev';
export const DEMO_OWNER_NAME = 'Fernwood Owner';
export const SEED_DOCUMENTS_DIRECTORY = fileURLToPath(
  new URL('../seed/fernwood/', import.meta.url),
);

const DOCUMENT_TITLES: Record<string, string> = {
  'catalog-and-prices.md': 'Catalog and prices',
  'delivery-and-pickup.md': 'Delivery and pickup',
  'frequently-asked-questions.md': 'Frequently asked questions',
  'hours-and-contact.md': 'Hours and contact',
  'plant-care-guide.md': 'Plant care guide',
  'returns-and-exchanges.md': 'Returns and exchanges',
};

const PASSWORD_BYTES = 32;
const DOCUMENT_LIST_LIMIT = 100;

export interface SeedDeps {
  db: Database;
  storage: ObjectStorage;
  llm: LlmProvider;
  logger: Logger;
  passwordHasher: PasswordHasher;
  embedDailyLimit: number;
  webOrigin: string;
  widgetPublicKey?: string;
  slug?: string;
  clock?: Clock;
  extractor?: TextExtractor;
  documentsDirectory?: string;
}

export interface SeedResult {
  organizationId: string;
  widgetPublicKey: string;
  documents: { id: string; status: DocumentStatus }[];
}

interface DemoOrganization {
  organization: Organization;
  owner: User;
}

const ensureDemoOrganization = (
  { db, passwordHasher }: SeedDeps,
  slug: string,
): Promise<DemoOrganization> =>
  db.transaction(async (tx) => {
    const existing = await findOrganizationBySlug(tx, slug);
    const existingOwner = await findActiveUserByEmail(tx, DEMO_OWNER_EMAIL);
    if (existing) {
      if (!existing.isDemo || existing.deletedAt !== null || !existingOwner) {
        throw new Error('the configured slug belongs to an organization that is not the demo');
      }
      return { organization: existing, owner: existingOwner };
    }
    const owner =
      existingOwner ??
      (await insertUser(tx, {
        id: uuidv7(),
        email: DEMO_OWNER_EMAIL,
        name: DEMO_OWNER_NAME,
        passwordHash: await passwordHasher.hash(randomBytes(PASSWORD_BYTES).toString('base64url')),
        locale: 'en',
      }));
    if (!owner) {
      throw new Error('could not create the demo owner');
    }
    const organization = await insertOrganization(tx, {
      id: uuidv7(),
      name: DEMO_ORGANIZATION_NAME,
      slug,
      defaultLocale: 'en',
      plan: 'pro',
      isDemo: true,
    });
    if (!organization) {
      throw new Error('could not create the demo organization');
    }
    await insertMembership(tx, {
      id: uuidv7(),
      organizationId: organization.id,
      userId: owner.id,
      role: 'owner',
    });
    return { organization, owner };
  });

const ensureDemoWidget = async (
  { db, clock = systemClock, logger, webOrigin, widgetPublicKey }: SeedDeps,
  organizationId: string,
): Promise<string> => {
  const { host, hostname } = new URL(webOrigin);
  const testMode = WIDGET_LOCAL_HOSTS.includes(hostname);
  const allowedDomains = normalizeAllowedDomains([host], testMode);
  if (allowedDomains.length === 0) {
    logger.warn({ organizationId }, 'the web origin cannot be a widget domain; none was allowed');
  }
  const existing = await findWidgetSettings(db, organizationId);
  const publicKey = widgetPublicKey ?? existing?.publicKey ?? generatePublicKey();
  await upsertWidgetSettings(db, organizationId, { publicKey, allowedDomains, testMode }, clock());
  return publicKey;
};

const readSeedFiles = async (directory: string) => {
  const names = (await readdir(directory)).filter((name) => name.endsWith('.md')).sort();
  return Promise.all(
    names.map(async (fileName) => ({
      fileName,
      content: await readFile(`${directory}/${fileName}`),
    })),
  );
};

const duplicateDocumentId = (error: unknown): string | undefined => {
  if (!(error instanceof AppError) || error.code !== 'DOCUMENT_DUPLICATE') return undefined;
  const id = error.details?.documentId;
  return typeof id === 'string' ? id : undefined;
};

const drainJobs = async (worker: Worker): Promise<void> => {
  while (await worker.runOnce()) {
    continue;
  }
};

export const seedDemoOrganization = async (deps: SeedDeps): Promise<SeedResult> => {
  const {
    db,
    storage,
    llm,
    logger,
    embedDailyLimit,
    slug = DEMO_DEFAULT_SLUG,
    clock = systemClock,
    extractor = createInlineExtractor(),
    documentsDirectory = SEED_DOCUMENTS_DIRECTORY,
  } = deps;
  const { organization, owner } = await ensureDemoOrganization(deps, slug);
  const widgetPublicKey = await ensureDemoWidget(deps, organization.id);
  const documents = createDocumentsService({
    db,
    clock,
    storage,
    audit: createAuditService({ clock }),
    logger,
  });
  const actor = {
    userId: owner.id,
    organization: { id: organization.id, plan: organization.plan },
    ip: undefined,
  };
  for (const file of await readSeedFiles(documentsDirectory)) {
    const title = DOCUMENT_TITLES[file.fileName];
    let documentId: string;
    try {
      documentId = (await documents.upload(actor, file)).id;
    } catch (error) {
      const existingId = duplicateDocumentId(error);
      if (existingId === undefined) throw error;
      documentId = existingId;
    }
    if (title !== undefined) {
      const current = await documents.get(organization.id, documentId);
      if (current.title !== title) await documents.update(organization.id, documentId, { title });
    }
  }
  const worker = new Worker({
    db,
    logger,
    registry: registerJobHandlers({
      db,
      storage,
      llm,
      extractor,
      fetchPage: safeFetchPage,
      realtime: noopRealtimeHub,
      clock,
      logger,
      embedDailyLimit,
    }),
  });
  await drainJobs(worker);
  const sampleConversations = await db.transaction(async (tx) => {
    const account = await ensureDemoAccount(tx, {
      organizationId: organization.id,
      passwordHasher: deps.passwordHasher,
    });
    if ((await countConversations(tx, organization.id)) > 0) return 0;
    return insertSampleConversations(tx, {
      organizationId: organization.id,
      agentMembershipId: account.membershipId,
      now: clock(),
    });
  });
  const { items } = await documents.list(organization.id, { limit: DOCUMENT_LIST_LIMIT });
  const result = {
    organizationId: organization.id,
    widgetPublicKey,
    documents: items.map(({ id, status }) => ({ id, status })),
  };
  logger.info(
    {
      organizationId: organization.id,
      widgetPublicKey,
      demoAccount: DEMO_ACCOUNT_EMAIL,
      sampleConversations,
      documents: result.documents.length,
      ready: result.documents.filter(({ status }) => status === 'ready').length,
      failed: result.documents.filter(({ status }) => status === 'failed').length,
    },
    'demo organization seeded',
  );
  return result;
};

const runFromEnvironment = async (): Promise<void> => {
  const env = parseEnv(process.env);
  const logger = createLogger({ level: env.LOG_LEVEL });
  const pool = createPool(env.DATABASE_URL);
  const db = createDatabase(pool);
  try {
    await runMigrations(db);
    const { documents } = await seedDemoOrganization({
      db,
      storage: createStorage(env),
      llm: createLlmProvider(env),
      logger,
      passwordHasher: createPasswordHasher(),
      embedDailyLimit: env.PLATFORM_DAILY_EMBED_LIMIT,
      webOrigin: env.WEB_ORIGIN,
      ...(env.DEMO_WIDGET_PUBLIC_KEY === undefined
        ? {}
        : { widgetPublicKey: env.DEMO_WIDGET_PUBLIC_KEY }),
      ...(env.DEMO_ORG_SLUG === undefined ? {} : { slug: env.DEMO_ORG_SLUG }),
    });
    if (documents.some(({ status }) => status !== 'ready')) {
      process.exitCode = 1;
    }
  } finally {
    await pool.end();
  }
};

if (isMainModule(import.meta.url)) {
  await runFromEnvironment();
}
