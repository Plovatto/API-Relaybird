import { eq } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { afterEach, describe, expect, it } from 'vitest';
import {
  memberships,
  organizations,
  recoveryCodes,
  sessions,
  users,
} from '../../src/database/schema/index.js';
import { createTestDb, PGLITE_TIMEOUT_MS } from '../helpers/test-db.js';
import { buildMembership, buildOrganization, buildUser } from '../helpers/identity-rows.js';

const closers: (() => Promise<void>)[] = [];

const openDb = async () => {
  const testDb = await createTestDb();
  closers.push(testDb.close);
  return testDb.db;
};

describe('identity schema on PGlite', { timeout: PGLITE_TIMEOUT_MS }, () => {
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((close) => close()));
  });

  it('RN-02 the database rejects a second owner in the same organization', async () => {
    const db = await openDb();
    const [first, second] = [buildUser(), buildUser()];
    const organization = buildOrganization();
    await db.insert(users).values([first, second]);
    await db.insert(organizations).values(organization);
    await db.insert(memberships).values(buildMembership(organization.id, first.id, 'owner'));

    await expect(
      db.insert(memberships).values(buildMembership(organization.id, second.id, 'owner')),
    ).rejects.toThrow();
    await expect(
      db.insert(memberships).values(buildMembership(organization.id, second.id, 'admin')),
    ).resolves.toBeDefined();
  });

  it('rejects a duplicate email and an email that is not lowercase', async () => {
    const db = await openDb();
    await db.insert(users).values(buildUser({ email: 'ana@example.com' }));

    await expect(
      db.insert(users).values(buildUser({ email: 'ana@example.com' })),
    ).rejects.toThrow();
    await expect(
      db.insert(users).values(buildUser({ email: 'Bob@Example.com' })),
    ).rejects.toThrow();
  });

  it('rejects invalid locale, theme, role and plan values', async () => {
    const db = await openDb();
    const user = buildUser();
    const organization = buildOrganization();
    await db.insert(users).values(user);
    await db.insert(organizations).values(organization);

    await expect(db.insert(users).values(buildUser({ locale: 'fr' as 'pt' }))).rejects.toThrow();
    await expect(
      db.insert(users).values(buildUser({ theme: 'blue' as 'light' })),
    ).rejects.toThrow();
    await expect(
      db.insert(organizations).values(buildOrganization({ plan: 'gold' as 'free' })),
    ).rejects.toThrow();
    await expect(
      db.insert(memberships).values(buildMembership(organization.id, user.id, 'boss' as 'owner')),
    ).rejects.toThrow();
  });

  it('applies the organization defaults', async () => {
    const db = await openDb();
    const organization = buildOrganization();
    await db.insert(organizations).values(organization);

    const [row] = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, organization.id));

    expect(row).toMatchObject({ plan: 'free', timezone: 'America/Sao_Paulo', defaultLocale: 'en' });
  });

  it('removes sessions, recovery codes and memberships when the user is deleted', async () => {
    const db = await openDb();
    const user = buildUser();
    const organization = buildOrganization();
    await db.insert(users).values(user);
    await db.insert(organizations).values(organization);
    await db.insert(memberships).values(buildMembership(organization.id, user.id, 'owner'));
    await db.insert(recoveryCodes).values({ id: uuidv7(), userId: user.id, codeHash: 'h' });
    await db.insert(sessions).values({
      id: uuidv7(),
      userId: user.id,
      tokenHash: 'token',
      expiresAt: new Date(),
    });

    await db.delete(users).where(eq(users.id, user.id));

    expect(await db.select().from(memberships)).toEqual([]);
    expect(await db.select().from(recoveryCodes)).toEqual([]);
    expect(await db.select().from(sessions)).toEqual([]);
  });

  it('rejects a duplicate session token hash', async () => {
    const db = await openDb();
    const user = buildUser();
    await db.insert(users).values(user);
    const row = { userId: user.id, tokenHash: 'same', expiresAt: new Date() };
    await db.insert(sessions).values({ id: uuidv7(), ...row });

    await expect(db.insert(sessions).values({ id: uuidv7(), ...row })).rejects.toThrow();
  });
});
