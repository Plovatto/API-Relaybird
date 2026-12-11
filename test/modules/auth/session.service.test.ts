import { eq } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sessions, users } from '../../../src/database/schema/index.js';
import { hashToken } from '../../../src/lib/tokens.js';
import { createSessionService } from '../../../src/modules/auth/session.service.js';
import { buildUser } from '../../helpers/identity-rows.js';
import { only } from '../../helpers/rows.js';
import { createTestDb, PGLITE_TIMEOUT_MS } from '../../helpers/test-db.js';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const START = new Date('2026-01-01T00:00:00.000Z');

describe('session service', () => {
  let testDb: Awaited<ReturnType<typeof createTestDb>>;
  let now = START;
  const clock = () => now;

  beforeAll(async () => {
    testDb = await createTestDb();
  }, PGLITE_TIMEOUT_MS);

  afterAll(async () => {
    await testDb.close();
  });

  const setup = async () => {
    now = START;
    const user = only(await testDb.db.insert(users).values(buildUser()).returning());
    const service = createSessionService({ db: testDb.db, clock });
    return { user, service };
  };

  const rowFor = async (token: string) => {
    return only(
      await testDb.db
        .select()
        .from(sessions)
        .where(eq(sessions.tokenHash, hashToken(token))),
    );
  };

  it('SEG-04 stores only the SHA-256 of the token and an approximate IP', async () => {
    const { user, service } = await setup();

    const { token } = await service.create(user.id, { userAgent: 'Agent/1.0', ip: '203.0.113.77' });

    const row = await rowFor(token);
    expect(row.tokenHash).toBe(hashToken(token));
    expect(row.tokenHash).not.toBe(token);
    expect(row.ip).toBe('203.0.113.0');
    expect(row.userAgent).toBe('Agent/1.0');
    expect(row.expiresAt.getTime()).toBe(START.getTime() + 30 * DAY_MS);
  });

  it('RF-AUTH-05 truncates the stored user agent to 512 characters', async () => {
    const { user, service } = await setup();

    const { token } = await service.create(user.id, { userAgent: 'a'.repeat(600) });

    expect((await rowFor(token)).userAgent).toHaveLength(512);
  });

  it('RF-AUTH-04 resolves a valid token and answers undefined for an unknown one', async () => {
    const { user, service } = await setup();
    const { token } = await service.create(user.id, {});

    await expect(service.resolve(token)).resolves.toMatchObject({ userId: user.id });
    await expect(service.resolve('unknown-token')).resolves.toBeUndefined();
  });

  it('RF-AUTH-04 refuses a revoked session', async () => {
    const { user, service } = await setup();
    const { token } = await service.create(user.id, {});
    await testDb.db
      .update(sessions)
      .set({ revokedAt: now })
      .where(eq(sessions.tokenHash, hashToken(token)));

    await expect(service.resolve(token)).resolves.toBeUndefined();
  });

  it('RF-AUTH-04 refuses a session idle for 7 days but not for 6', async () => {
    const { user, service } = await setup();
    const { token } = await service.create(user.id, {});

    now = new Date(START.getTime() + 6 * DAY_MS);
    await expect(service.resolve(token)).resolves.toBeDefined();

    now = new Date(now.getTime() + 7 * DAY_MS);
    await expect(service.resolve(token)).resolves.toBeUndefined();
  });

  it('RF-AUTH-04 refuses a session after 30 days even when it was used recently', async () => {
    const { user, service } = await setup();
    const { token } = await service.create(user.id, {});
    now = new Date(START.getTime() + 30 * DAY_MS + 1000);
    await testDb.db
      .update(sessions)
      .set({ lastUsedAt: now })
      .where(eq(sessions.tokenHash, hashToken(token)));

    await expect(service.resolve(token)).resolves.toBeUndefined();
  });

  it('RF-AUTH-04 refuses the session of a deleted user', async () => {
    const { user, service } = await setup();
    const { token } = await service.create(user.id, {});
    await testDb.db.update(users).set({ deletedAt: now }).where(eq(users.id, user.id));

    await expect(service.resolve(token)).resolves.toBeUndefined();
  });

  it('RF-AUTH-04 writes last_used_at at most once per minute', async () => {
    const { user, service } = await setup();
    const { token } = await service.create(user.id, {});

    now = new Date(START.getTime() + 30_000);
    await service.resolve(token);
    expect((await rowFor(token)).lastUsedAt).toEqual(START);

    now = new Date(START.getTime() + 61_000);
    await service.resolve(token);
    expect((await rowFor(token)).lastUsedAt).toEqual(now);

    const touchedAt = now;
    now = new Date(now.getTime() + 59_000);
    await service.resolve(token);
    expect((await rowFor(token)).lastUsedAt).toEqual(touchedAt);
  });

  it('RF-AUTH-04 the 21st session revokes the least recently used one', async () => {
    const { user, service } = await setup();
    const tokens: string[] = [];
    for (let index = 0; index < 21; index += 1) {
      now = new Date(START.getTime() + index * 1000);
      tokens.push((await service.create(user.id, {})).token);
    }

    const [oldest = '', ...others] = tokens;
    expect((await rowFor(oldest)).revokedAt).not.toBeNull();
    for (const token of others) {
      expect((await rowFor(token)).revokedAt).toBeNull();
    }
  });

  it('SEG-20 the 201st demo session evicts the oldest one and reports it for disconnection', async () => {
    const { user, service } = await setup();
    await testDb.db.update(users).set({ isDemo: true }).where(eq(users.id, user.id));
    const rows = Array.from({ length: 200 }, (_, index) => ({
      id: uuidv7(),
      userId: user.id,
      tokenHash: `demo-cap-${uuidv7()}`,
      createdAt: new Date(START.getTime() + index * 1000),
      lastUsedAt: new Date(START.getTime() + index * 1000),
      expiresAt: new Date(START.getTime() + 8 * HOUR_MS),
    }));
    await testDb.db.insert(sessions).values(rows);

    now = new Date(START.getTime() + 200 * 1000);
    const last = await service.create(user.id, {}, testDb.db);

    expect(last.evictedSessionIds).toEqual([rows[0]?.id]);
    const revoked = await testDb.db
      .select()
      .from(sessions)
      .where(eq(sessions.id, rows[0]?.id ?? ''));
    const kept = await testDb.db
      .select()
      .from(sessions)
      .where(eq(sessions.id, rows[1]?.id ?? ''));
    expect(revoked[0]?.revokedAt).not.toBeNull();
    expect(kept[0]?.revokedAt).toBeNull();
  });

  it('SEG-04 stores an IPv4 address as /24 and an IPv6 address as /48', async () => {
    const { user, service } = await setup();

    const { token: v4 } = await service.create(user.id, { ip: '198.51.100.200' });
    const { token: v6 } = await service.create(user.id, {
      ip: '2001:db8:abcd:1234:5678::1',
    });

    expect((await rowFor(v4)).ip).toBe('198.51.100.0');
    expect((await rowFor(v6)).ip).toBe('2001:db8:abcd::');
  });
});
