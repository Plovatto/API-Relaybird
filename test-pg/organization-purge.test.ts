import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { createLogger } from '../src/config/logger.js';
import { jobs, memberships, organizations, users } from '../src/database/schema/index.js';
import { enqueue } from '../src/jobs/enqueue.js';
import { HandlerRegistry } from '../src/jobs/registry.js';
import { Worker } from '../src/jobs/worker.js';
import {
  createOrganizationPurgeHandler,
  ORGANIZATION_PURGE_JOB,
} from '../src/modules/organizations/index.js';
import { MemoryStorage } from '../src/storage/index.js';
import { buildMembership, buildOrganization, buildUser } from '../test/helpers/identity-rows.js';
import { createPgTestDb } from './helpers/pg-test-db.js';

const closers: (() => Promise<void>)[] = [];

describe('organization purge on real Postgres', () => {
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((close) => close()));
  });

  it('RF-ORG-10 the real worker purges a deleted organization and its memberships', async () => {
    const { db, close } = await createPgTestDb();
    closers.push(close);
    const user = buildUser();
    const organization = buildOrganization({ deletedAt: new Date() });
    await db.insert(users).values(user);
    await db.insert(organizations).values(organization);
    await db.insert(memberships).values(buildMembership(organization.id, user.id, 'owner'));
    const jobId = await enqueue(db, {
      type: ORGANIZATION_PURGE_JOB,
      payload: { organizationId: organization.id },
    });
    const logger = createLogger({ level: 'silent' });
    const worker = new Worker({
      db,
      registry: new HandlerRegistry().register(
        ORGANIZATION_PURGE_JOB,
        createOrganizationPurgeHandler(db, new MemoryStorage(), logger),
      ),
      logger,
    });

    while (await worker.runOnce()) {
      continue;
    }

    expect(
      await db.select().from(organizations).where(eq(organizations.id, organization.id)),
    ).toEqual([]);
    expect(
      await db.select().from(memberships).where(eq(memberships.organizationId, organization.id)),
    ).toEqual([]);
    const [job] = await db.select().from(jobs).where(eq(jobs.id, jobId));
    expect(job?.status).toBe('done');
  });
});
