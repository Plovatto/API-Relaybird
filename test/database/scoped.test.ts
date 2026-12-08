import { eq } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { afterEach, describe, expect, it } from 'vitest';
import { scoped } from '../../src/database/scoped.js';
import { memberships, organizations, users } from '../../src/database/schema/index.js';
import { buildMembership, buildOrganization, buildUser } from '../helpers/identity-rows.js';
import { createTestDb, PGLITE_TIMEOUT_MS } from '../helpers/test-db.js';

const closers: (() => Promise<void>)[] = [];

const seedTwoOrganizations = async () => {
  const testDb = await createTestDb();
  closers.push(testDb.close);
  const { db } = testDb;
  const [orgA, orgB] = [buildOrganization(), buildOrganization()];
  const [ownerA, agentA, ownerB, agentB] = [buildUser(), buildUser(), buildUser(), buildUser()];
  await db.insert(users).values([ownerA, agentA, ownerB, agentB]);
  await db.insert(organizations).values([orgA, orgB]);
  const rows = {
    ownerA: buildMembership(orgA.id, ownerA.id, 'owner'),
    agentA: buildMembership(orgA.id, agentA.id, 'agent'),
    ownerB: buildMembership(orgB.id, ownerB.id, 'owner'),
    agentB: buildMembership(orgB.id, agentB.id, 'agent'),
  };
  await db.insert(memberships).values(Object.values(rows));
  return { db, orgA, orgB, rows };
};

const idsOf = (list: { id: string }[]): string[] => list.map((row) => row.id).sort();

describe('scoped(db, organizationId)', { timeout: PGLITE_TIMEOUT_MS }, () => {
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((close) => close()));
  });

  it('SEG-01 select never returns rows of another organization', async () => {
    const { db, orgA, orgB, rows } = await seedTwoOrganizations();

    const inA = await scoped(db, orgA.id).select(memberships);
    const inB = await scoped(db, orgB.id).select(memberships);

    expect(idsOf(inA)).toEqual([rows.ownerA.id, rows.agentA.id].sort());
    expect(idsOf(inB)).toEqual([rows.ownerB.id, rows.agentB.id].sort());
  });

  it('SEG-01 select with a filter still stays inside the organization', async () => {
    const { db, orgA, rows } = await seedTwoOrganizations();

    const agents = await scoped(db, orgA.id).select(memberships, eq(memberships.role, 'agent'));
    const foreign = await scoped(db, orgA.id).select(
      memberships,
      eq(memberships.id, rows.agentB.id),
    );

    expect(idsOf(agents)).toEqual([rows.agentA.id]);
    expect(foreign).toEqual([]);
  });

  it('SEG-01 select returns nothing for an organization without rows', async () => {
    const { db } = await seedTwoOrganizations();

    expect(await scoped(db, uuidv7()).select(memberships)).toEqual([]);
  });

  it('SEG-01 insert always sets the scoped organization, even when another one is smuggled in', async () => {
    const { db, orgA, orgB } = await seedTwoOrganizations();
    const newcomer = buildUser();
    await db.insert(users).values(newcomer);
    const smuggled = {
      id: uuidv7(),
      userId: newcomer.id,
      role: 'agent' as const,
      organizationId: orgB.id,
    };

    const [inserted] = await scoped(db, orgA.id).insert(memberships, [smuggled]);

    expect(inserted).toMatchObject({ id: smuggled.id, organizationId: orgA.id });
    const stored = await db.select().from(memberships).where(eq(memberships.id, smuggled.id));
    expect(stored).toMatchObject([{ organizationId: orgA.id }]);
  });

  it('SEG-01 update never touches rows of another organization', async () => {
    const { db, orgA, rows } = await seedTwoOrganizations();

    const touchedForeign = await scoped(db, orgA.id).update(
      memberships,
      { role: 'admin' },
      eq(memberships.id, rows.agentB.id),
    );
    const touchedOwn = await scoped(db, orgA.id).update(
      memberships,
      { role: 'admin' },
      eq(memberships.id, rows.agentA.id),
    );

    expect(touchedForeign).toEqual([]);
    expect(idsOf(touchedOwn)).toEqual([rows.agentA.id]);
    const [foreign] = await db.select().from(memberships).where(eq(memberships.id, rows.agentB.id));
    expect(foreign).toMatchObject({ role: 'agent' });
  });

  it('SEG-01 update without a filter changes only the scoped organization', async () => {
    const { db, orgA, orgB, rows } = await seedTwoOrganizations();

    const updated = await scoped(db, orgA.id).update(memberships, { updatedAt: new Date(0) });

    expect(idsOf(updated)).toEqual([rows.ownerA.id, rows.agentA.id].sort());
    const untouched = await scoped(db, orgB.id).select(memberships);
    expect(untouched.every((row) => row.updatedAt.getTime() !== 0)).toBe(true);
  });

  it('SEG-01 update cannot move a row to another organization', async () => {
    const { db, orgA, orgB, rows } = await seedTwoOrganizations();
    const smuggled = { role: 'admin' as const, organizationId: orgB.id };

    await scoped(db, orgA.id).update(memberships, smuggled, eq(memberships.id, rows.agentA.id));

    const [row] = await db.select().from(memberships).where(eq(memberships.id, rows.agentA.id));
    expect(row).toMatchObject({ organizationId: orgA.id, role: 'admin' });
  });

  it('SEG-01 remove never deletes rows of another organization', async () => {
    const { db, orgA, rows } = await seedTwoOrganizations();

    const removedForeign = await scoped(db, orgA.id).remove(
      memberships,
      eq(memberships.id, rows.agentB.id),
    );

    expect(removedForeign).toEqual([]);
    const stillThere = await db
      .select()
      .from(memberships)
      .where(eq(memberships.id, rows.agentB.id));
    expect(stillThere).toHaveLength(1);
  });

  it('SEG-01 remove without a filter deletes only the scoped organization', async () => {
    const { db, orgA, orgB, rows } = await seedTwoOrganizations();

    const removed = await scoped(db, orgA.id).remove(memberships);

    expect(idsOf(removed)).toEqual([rows.ownerA.id, rows.agentA.id].sort());
    expect(idsOf(await db.select().from(memberships))).toEqual(
      [rows.ownerB.id, rows.agentB.id].sort(),
    );
    expect(idsOf(await scoped(db, orgB.id).select(memberships))).toEqual(
      [rows.ownerB.id, rows.agentB.id].sort(),
    );
  });

  it('exposes the organization id it is bound to', async () => {
    const { db, orgA } = await seedTwoOrganizations();

    expect(scoped(db, orgA.id).organizationId).toBe(orgA.id);
  });
});
