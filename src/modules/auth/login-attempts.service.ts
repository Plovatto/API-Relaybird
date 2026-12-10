import { v7 as uuidv7 } from 'uuid';
import {
  ACCOUNT_LOCK_MS,
  LOGIN_FAILURE_RETENTION_MS,
  LOGIN_FAILURE_WINDOW_MS,
  MAX_FAILURES_PER_EMAIL,
  MAX_FAILURES_PER_IP,
} from '../../config/login-limits.js';
import type { Database } from '../../database/client.js';
import type { LoginFailureKind, User } from '../../database/schema/index.js';
import { AppError } from '../../lib/app-error.js';
import type { Clock } from '../../lib/clock.js';
import { messages } from '../../lib/messages.js';
import type { PasswordHasher } from '../../lib/password.js';
import { authMessages } from './auth.messages.js';
import { findUserById } from './auth.repository.js';
import {
  deleteLoginFailuresBefore,
  insertLoginFailure,
  summarizeEmailFailures,
  summarizeIpFailures,
} from './login-failure.repository.js';

export interface LoginAttemptsDeps {
  db: Database;
  clock: Clock;
  passwordHasher: PasswordHasher;
}

export interface AttemptSource {
  email: string;
  ip?: string | undefined;
}

export interface PasswordAttempt extends AttemptSource {
  kind: LoginFailureKind;
  password: string;
  passwordHash: string | undefined;
}

const secondsUntil = (target: Date, now: Date): number =>
  Math.max(1, Math.ceil((target.getTime() - now.getTime()) / 1000));

export const createLoginAttempts = ({ db, clock, passwordHasher }: LoginAttemptsDeps) => {
  const assertAllowed = async ({ email, ip }: AttemptSource): Promise<void> => {
    const now = clock();
    const since = new Date(now.getTime() - LOGIN_FAILURE_WINDOW_MS);
    if (ip) {
      const byIp = await summarizeIpFailures(db, ip, since);
      if (byIp.total >= MAX_FAILURES_PER_IP && byIp.oldest) {
        const retryAfterSeconds = secondsUntil(
          new Date(byIp.oldest.getTime() + LOGIN_FAILURE_WINDOW_MS),
          now,
        );
        throw new AppError(429, 'RATE_LIMITED', messages.RATE_LIMITED, { retryAfterSeconds });
      }
    }
    const byEmail = await summarizeEmailFailures(db, email, since);
    if (byEmail.total >= MAX_FAILURES_PER_EMAIL && byEmail.latest) {
      const retryAfterSeconds = secondsUntil(
        new Date(byEmail.latest.getTime() + ACCOUNT_LOCK_MS),
        now,
      );
      throw new AppError(429, 'ACCOUNT_LOCKED', authMessages.ACCOUNT_LOCKED, {
        retryAfterSeconds,
      });
    }
  };

  const recordFailure = async (
    { email, ip }: AttemptSource,
    kind: LoginFailureKind,
  ): Promise<void> => {
    const now = clock();
    await deleteLoginFailuresBefore(db, new Date(now.getTime() - LOGIN_FAILURE_RETENTION_MS));
    await insertLoginFailure(db, {
      id: uuidv7(),
      email,
      ip: ip ?? null,
      kind,
      createdAt: now,
    });
  };

  const attempt = async ({ kind, password, passwordHash, ...source }: PasswordAttempt) => {
    await assertAllowed(source);
    const valid =
      passwordHash === undefined
        ? await passwordHasher.verifyDummy(password)
        : await passwordHasher.verify(password, passwordHash);
    if (!valid) {
      await recordFailure(source, kind);
      throw new AppError(401, 'INVALID_CREDENTIALS', authMessages.INVALID_CREDENTIALS);
    }
  };

  const confirmPassword = (
    user: Pick<User, 'email' | 'passwordHash'>,
    password: string,
    ip: string | undefined,
  ): Promise<void> =>
    attempt({
      email: user.email,
      ip,
      kind: 'confirmation',
      password,
      passwordHash: user.passwordHash,
    });

  const confirmUserPassword = async (
    userId: string,
    password: string,
    ip: string | undefined,
  ): Promise<void> => {
    const user = await findUserById(db, userId);
    if (!user) throw new AppError(401, 'UNAUTHENTICATED', messages.UNAUTHENTICATED);
    await confirmPassword(user, password, ip);
  };

  return { assertAllowed, recordFailure, attempt, confirmPassword, confirmUserPassword };
};

export type LoginAttempts = ReturnType<typeof createLoginAttempts>;
