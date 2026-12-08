import { eq } from 'drizzle-orm';
import request from 'supertest';
import { v7 as uuidv7 } from 'uuid';
import { describe, expect, it } from 'vitest';
import { createLogger } from '../../../src/config/logger.js';
import { jobs, memberships, organizations } from '../../../src/database/schema/index.js';
import { HandlerRegistry, Worker } from '../../../src/jobs/index.js';
import {
  createOrganizationPurgeHandler,
  ORGANIZATION_PURGE_JOB,
} from '../../../src/modules/organizations/index.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { signUp, TEST_PASSWORD } from '../../helpers/auth.js';
import { buildMembership, buildOrganization } from '../../helpers/identity-rows.js';
import { only } from '../../helpers/rows.js';

const purgeContext = (organizationId: string) => ({
  id: uuidv7(),
  type: ORGANIZATION_PURGE_JOB,
  payload: { organizationId },
  attempt: 0,
  maxAttempts: 4,
  isFinalAttempt: false,
  extendLease: () => Promise.resolve(true),
});

const deletedOrganizationWithMember = async () => {
  const db = sharedDb();
  const organization = buildOrganization({ deletedAt: new Date() });
  await db.insert(organizations).values(organization);
  const member = await signUp(buildTestApp());
  await db
    .insert(memberships)
    .values(buildMembership(organization.id, member.body.user.id, 'agent'));
  return organization.id;
};

describe('organization.purge job', () => {
  it('RF-ORG-10 deletes the organization row and cascades to its memberships', async () => {
    const db = sharedDb();
    const organizationId = await deletedOrganizationWithMember();

    await createOrganizationPurgeHandler(db)(purgeContext(organizationId));

    expect(
      await db.select().from(organizations).where(eq(organizations.id, organizationId)),
    ).toEqual([]);
    expect(
      await db.select().from(memberships).where(eq(memberships.organizationId, organizationId)),
    ).toEqual([]);
  });

  it('RF-ORG-10 is idempotent when run twice', async () => {
    const db = sharedDb();
    const organizationId = await deletedOrganizationWithMember();
    const handler = createOrganizationPurgeHandler(db);

    await handler(purgeContext(organizationId));
    await handler(purgeContext(organizationId));

    expect(
      await db.select().from(organizations).where(eq(organizations.id, organizationId)),
    ).toEqual([]);
  });

  it('RF-ORG-10 never purges an organization that is not marked as deleted', async () => {
    const db = sharedDb();
    const organization = buildOrganization();
    await db.insert(organizations).values(organization);

    await createOrganizationPurgeHandler(db)(purgeContext(organization.id));

    expect(
      await db.select().from(organizations).where(eq(organizations.id, organization.id)),
    ).toHaveLength(1);
  });

  it('RF-ORG-10 the deletion route enqueues the job and the worker purges the organization', async () => {
    const db = sharedDb();
    const app = buildTestApp();
    const owner = await signUp(app);
    const { id, name } = owner.body.organization;

    await request(app)
      .delete(`/api/orgs/${id}`)
      .set('Origin', webOrigin)
      .set('Cookie', owner.cookie)
      .send({ name, password: TEST_PASSWORD });
    const queued = only(
      (await db.select().from(jobs).where(eq(jobs.type, ORGANIZATION_PURGE_JOB))).filter(
        (job) => job.payload['organizationId'] === id,
      ),
    );
    const worker = new Worker({
      db,
      registry: new HandlerRegistry().register(
        ORGANIZATION_PURGE_JOB,
        createOrganizationPurgeHandler(db),
      ),
      logger: createLogger({ level: 'silent' }),
    });
    while (await worker.runOnce()) {
      continue;
    }

    expect(queued.status).toBe('queued');
    expect(await db.select().from(organizations).where(eq(organizations.id, id))).toEqual([]);
    expect(only(await db.select().from(jobs).where(eq(jobs.id, queued.id))).status).toBe('done');
  });
});
