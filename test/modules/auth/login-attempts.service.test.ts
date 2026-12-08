import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loginFailures } from '../../../src/database/schema/index.js';
import { AppError } from '../../../src/lib/app-error.js';
import { createLoginAttempts } from '../../../src/modules/auth/login-attempts.service.js';
import { createFastPasswordHasher } from '../../helpers/fast-password-hasher.js';
import { createTestDb, PGLITE_TIMEOUT_MS } from '../../helpers/test-db.js';

const MINUTE_MS = 60_000;
const START = new Date('2026-05-01T00:00:00.000Z');

describe('login attempts service', () => {
  let testDb: Awaited<ReturnType<typeof createTestDb>>;
  let now = START;
  const hasher = createFastPasswordHasher();

  beforeAll(async () => {
    testDb = await createTestDb();
  }, PGLITE_TIMEOUT_MS);

  afterAll(async () => {
    await testDb.close();
  });

  const setup = async (email: string) => {
    now = START;
    const attempts = createLoginAttempts({
      db: testDb.db,
      clock: () => now,
      passwordHasher: hasher,
    });
    const user = { email, passwordHash: await hasher.hash('right-password-1') };
    return { attempts, user };
  };

  const errorOf = async (promise: Promise<unknown>) => {
    try {
      await promise;
    } catch (error) {
      if (error instanceof AppError) return error;
      throw error;
    }
    throw new Error('expected the call to fail');
  };

  it('SEG-03 confirmPassword accepts the right password and records nothing', async () => {
    const { attempts, user } = await setup('ok@example.com');

    await attempts.confirmPassword(user, 'right-password-1', '203.0.113.5');

    const rows = await testDb.db
      .select()
      .from(loginFailures)
      .where(eq(loginFailures.email, user.email));
    expect(rows).toHaveLength(0);
  });

  it('SEG-03 confirmPassword answers INVALID_CREDENTIALS and counts the failure as a confirmation', async () => {
    const { attempts, user } = await setup('wrong@example.com');

    const error = await errorOf(attempts.confirmPassword(user, 'nope', '203.0.113.6'));

    expect(error).toMatchObject({ status: 401, code: 'INVALID_CREDENTIALS' });
    const [row] = await testDb.db
      .select()
      .from(loginFailures)
      .where(eq(loginFailures.email, user.email));
    expect(row).toMatchObject({ kind: 'confirmation', ip: '203.0.113.6' });
  });

  it('SEG-03 confirmation failures share the counter with login failures and lock the email', async () => {
    const { attempts, user } = await setup('shared@example.com');
    for (let index = 0; index < 3; index += 1) {
      await attempts.recordFailure({ email: user.email, ip: '203.0.113.7' }, 'login');
    }
    for (let index = 0; index < 2; index += 1) {
      await errorOf(attempts.confirmPassword(user, 'nope', '203.0.113.8'));
    }

    const error = await errorOf(attempts.confirmPassword(user, 'right-password-1', '203.0.113.9'));

    expect(error).toMatchObject({
      status: 429,
      code: 'ACCOUNT_LOCKED',
      details: { retryAfterSeconds: 15 * 60 },
    });
    now = new Date(now.getTime() + 15 * MINUTE_MS);
    await attempts.confirmPassword(user, 'right-password-1', '203.0.113.9');
  });

  it('SEG-03 recovery failures count in the same email counter', async () => {
    const { attempts } = await setup('recovery@example.com');
    for (let index = 0; index < 5; index += 1) {
      await attempts.recordFailure({ email: 'recovery@example.com' }, 'recovery');
    }

    const error = await errorOf(attempts.assertAllowed({ email: 'recovery@example.com' }));

    expect(error).toMatchObject({ status: 429, code: 'ACCOUNT_LOCKED' });
  });
});
