import { eq } from 'drizzle-orm';
import request from 'supertest';
import { v7 as uuidv7 } from 'uuid';
import { describe, expect, it } from 'vitest';
import { createLogger } from '../../../src/config/logger.js';
import {
  auditEvents,
  jobs,
  memberships,
  organizations,
} from '../../../src/database/schema/index.js';
import { HandlerRegistry, Worker } from '../../../src/jobs/index.js';
import {
  createOrganizationPurgeHandler,
  ORGANIZATION_PURGE_JOB,
} from '../../../src/modules/organizations/index.js';
import { documentKey, MemoryStorage } from '../../../src/storage/index.js';
import { buildTestApp, sharedDb, webOrigin } from '../../fixtures/app.js';
import { signUp, TEST_PASSWORD } from '../../helpers/auth.js';
import { buildAuditEvent } from '../../helpers/audit-rows.js';
import { buildMembership, buildOrganization } from '../../helpers/identity-rows.js';
import { buildJobContext } from '../../helpers/job-context.js';
import { captureLines } from '../../helpers/log-capture.js';
import { only } from '../../helpers/rows.js';

const silentLogger = createLogger({ level: 'silent' });

const purgeContext = (organizationId: string) =>
  buildJobContext(ORGANIZATION_PURGE_JOB, { organizationId });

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

    await createOrganizationPurgeHandler(
      db,
      new MemoryStorage(),
      silentLogger,
    )(purgeContext(organizationId));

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
    const handler = createOrganizationPurgeHandler(db, new MemoryStorage(), silentLogger);

    await handler(purgeContext(organizationId));
    await handler(purgeContext(organizationId));

    expect(
      await db.select().from(organizations).where(eq(organizations.id, organizationId)),
    ).toEqual([]);
  });

  it('RF-ORG-10 purge deletes every stored object of the organization and none of another', async () => {
    const db = sharedDb();
    const organizationId = await deletedOrganizationWithMember();
    const otherKey = documentKey(uuidv7(), uuidv7());
    const storage = new MemoryStorage();
    await storage.put(documentKey(organizationId, uuidv7()), Buffer.from('a'));
    await storage.put(documentKey(organizationId, uuidv7()), Buffer.from('b'));
    await storage.put(otherKey, Buffer.from('c'));

    await createOrganizationPurgeHandler(db, storage, silentLogger)(purgeContext(organizationId));

    expect(storage.keys()).toEqual([otherKey]);
  });

  it('RF-ORG-10 purge keeps the stored objects of an organization that is not deleted', async () => {
    const db = sharedDb();
    const organization = buildOrganization();
    await db.insert(organizations).values(organization);
    const storage = new MemoryStorage();
    const key = documentKey(organization.id, uuidv7());
    await storage.put(key, Buffer.from('a'));

    await createOrganizationPurgeHandler(db, storage, silentLogger)(purgeContext(organization.id));

    expect(storage.keys()).toEqual([key]);
  });

  it('RF-ORG-10 never purges an organization that is not marked as deleted', async () => {
    const db = sharedDb();
    const organization = buildOrganization();
    await db.insert(organizations).values(organization);

    await createOrganizationPurgeHandler(
      db,
      new MemoryStorage(),
      silentLogger,
    )(purgeContext(organization.id));

    expect(
      await db.select().from(organizations).where(eq(organizations.id, organization.id)),
    ).toHaveLength(1);
  });

  it('RF-ORG-10 the purge removes the org.deleted row with the organization', async () => {
    const db = sharedDb();
    const organizationId = await deletedOrganizationWithMember();
    await db.insert(auditEvents).values(buildAuditEvent(organizationId, { type: 'org.deleted' }));

    await createOrganizationPurgeHandler(
      db,
      new MemoryStorage(),
      silentLogger,
    )(purgeContext(organizationId));

    expect(
      await db.select().from(auditEvents).where(eq(auditEvents.organizationId, organizationId)),
    ).toEqual([]);
  });

  it('RF-ORG-10 the purge logs organization.purged with the id only', async () => {
    const db = sharedDb();
    const organizationId = await deletedOrganizationWithMember();
    const { destination, raw } = captureLines();
    const logger = createLogger({ level: 'info', destination });

    await createOrganizationPurgeHandler(
      db,
      new MemoryStorage(),
      logger,
    )(purgeContext(organizationId));

    const line = JSON.parse(raw().trim()) as Record<string, unknown>;
    expect(line).toMatchObject({ msg: 'organization.purged', organizationId });
    expect(line).not.toHaveProperty('name');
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
        createOrganizationPurgeHandler(db, new MemoryStorage(), silentLogger),
      ),
      logger: silentLogger,
    });
    while (await worker.runOnce()) {
      continue;
    }

    expect(queued.status).toBe('queued');
    expect(await db.select().from(organizations).where(eq(organizations.id, id))).toEqual([]);
    expect(only(await db.select().from(jobs).where(eq(jobs.id, queued.id))).status).toBe('done');
  });
});
