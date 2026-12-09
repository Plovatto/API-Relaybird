import { v7 as uuidv7 } from 'uuid';
import type { Database } from '../../database/client.js';
import { AppError } from '../../lib/app-error.js';
import type { Clock } from '../../lib/clock.js';
import { isCommonPassword } from '../../lib/common-passwords.js';
import { messages } from '../../lib/messages.js';
import type { PasswordHasher } from '../../lib/password.js';
import {
  formatRecoveryCode,
  generateRecoveryCodes,
  type RecoveryCodeHasher,
} from '../../lib/tokens.js';
import type { ClientContext } from './auth.model.js';
import { authMessages } from './auth.messages.js';
import { toUserProfile } from './auth.service.js';
import { findActiveUserByEmail, findUserById, insertRecoveryCodes } from './auth.repository.js';
import type { LoginAttempts } from './login-attempts.service.js';
import type {
  RecoverBody,
  RecoverResponse,
  RegenerateRecoveryCodesResponse,
} from './recovery.model.js';
import { recoveryMessages } from './recovery.messages.js';
import {
  consumeRecoveryCode,
  countUnusedRecoveryCodes,
  deleteRecoveryCodes,
  listUnusedRecoveryCodes,
  updatePasswordHash,
} from './recovery.repository.js';
import { noopRealtimeHub, type RealtimeHub } from '../../sockets/realtime-hub.js';
import type { SessionService } from './session.service.js';

export interface RecoveryServiceDeps {
  db: Database;
  clock: Clock;
  passwordHasher: PasswordHasher;
  recoveryCodeHasher: RecoveryCodeHasher;
  sessions: SessionService;
  loginAttempts: LoginAttempts;
  realtime?: RealtimeHub;
}

export interface RecoverResult {
  body: RecoverResponse;
  sessionToken: string;
}

export const createRecoveryService = ({
  db,
  clock,
  passwordHasher,
  recoveryCodeHasher,
  sessions,
  loginAttempts,
  realtime = noopRealtimeHub,
}: RecoveryServiceDeps) => {
  const rejectRecovery = async (source: { email: string; ip?: string | undefined }) => {
    await loginAttempts.recordFailure(source, 'recovery');
    throw new AppError(401, 'INVALID_RECOVERY_CODE', recoveryMessages.INVALID_RECOVERY_CODE);
  };

  const recover = async (input: RecoverBody, context: ClientContext): Promise<RecoverResult> => {
    if (isCommonPassword(input.newPassword)) {
      throw new AppError(400, 'PASSWORD_TOO_COMMON', authMessages.PASSWORD_TOO_COMMON);
    }
    const source = { email: input.email, ip: context.ip };
    await loginAttempts.assertAllowed(source);

    const user = await findActiveUserByEmail(db, input.email);
    const [passwordHash, unused] = await Promise.all([
      passwordHasher.hash(input.newPassword),
      user ? listUnusedRecoveryCodes(db, user.id) : [],
    ]);
    const matched = unused.reduce<(typeof unused)[number] | undefined>(
      (found, row) => (recoveryCodeHasher.matches(input.code, row.codeHash) ? row : found),
      undefined,
    );
    if (!user || !matched) return rejectRecovery(source);

    const result = await db.transaction(async (tx) => {
      const consumed = await consumeRecoveryCode(tx, matched.id, clock());
      if (!consumed) return undefined;
      await updatePasswordHash(tx, user.id, passwordHash, clock());
      const revokedSessionIds = await sessions.revokeAll(user.id, tx);
      const { token: sessionToken } = await sessions.create(user.id, context, tx);
      const remainingCodes = await countUnusedRecoveryCodes(tx, user.id);
      return { sessionToken, remainingCodes, revokedSessionIds };
    });
    if (!result) return rejectRecovery(source);
    realtime.disconnectSessions(result.revokedSessionIds);

    return {
      sessionToken: result.sessionToken,
      body: { user: toUserProfile(user), remainingCodes: result.remainingCodes },
    };
  };

  const regenerateCodes = async (
    userId: string,
    password: string,
    ip: string | undefined,
  ): Promise<RegenerateRecoveryCodesResponse> => {
    const user = await findUserById(db, userId);
    if (!user) throw new AppError(401, 'UNAUTHENTICATED', messages.UNAUTHENTICATED);
    await loginAttempts.confirmPassword(user, password, ip);
    const codes = generateRecoveryCodes();
    await db.transaction(async (tx) => {
      await deleteRecoveryCodes(tx, userId);
      await insertRecoveryCodes(
        tx,
        codes.map((code) => ({
          id: uuidv7(),
          userId,
          codeHash: recoveryCodeHasher.hash(code),
        })),
      );
    });
    return { recoveryCodes: codes.map(formatRecoveryCode) };
  };

  return { recover, regenerateCodes };
};

export type RecoveryService = ReturnType<typeof createRecoveryService>;
