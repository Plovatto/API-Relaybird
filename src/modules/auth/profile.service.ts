import type { Database } from '../../database/client.js';
import { AppError } from '../../lib/app-error.js';
import type { Clock } from '../../lib/clock.js';
import { isCommonPassword } from '../../lib/common-passwords.js';
import { messages } from '../../lib/messages.js';
import type { PasswordHasher } from '../../lib/password.js';
import { demoReadOnlyError } from '../../middleware/demo-guard.js';
import type { AuthContext, ClientContext } from './auth.model.js';
import { authMessages } from './auth.messages.js';
import { findUserById } from './auth.repository.js';
import type { LoginAttempts } from './login-attempts.service.js';
import type { ChangePasswordBody, ProfileResponse, UpdateProfileBody } from './profile.model.js';
import { updateUserPasswordHash, updateUserProfile } from './profile.repository.js';
import { noopRealtimeHub, type RealtimeHub } from '../../sockets/realtime-hub.js';
import type { SessionService } from './session.service.js';
import { toUserProfile } from './auth.service.js';

export interface ProfileServiceDeps {
  db: Database;
  clock: Clock;
  passwordHasher: PasswordHasher;
  sessions: SessionService;
  loginAttempts: LoginAttempts;
  realtime?: RealtimeHub;
}

export interface PasswordChangeResult {
  body: ProfileResponse;
  sessionToken: string;
}

const unauthenticated = () => new AppError(401, 'UNAUTHENTICATED', messages.UNAUTHENTICATED);

export const createProfileService = ({
  db,
  clock,
  passwordHasher,
  sessions,
  loginAttempts,
  realtime = noopRealtimeHub,
}: ProfileServiceDeps) => {
  const updateProfile = async (
    { userId, isDemo }: AuthContext,
    changes: UpdateProfileBody,
  ): Promise<ProfileResponse> => {
    if (isDemo && changes.name !== undefined) throw demoReadOnlyError();
    const user = await updateUserProfile(db, userId, changes, clock());
    if (!user) throw unauthenticated();
    return { user: toUserProfile(user) };
  };

  const changePassword = async (
    { userId }: AuthContext,
    input: ChangePasswordBody,
    client: ClientContext,
  ): Promise<PasswordChangeResult> => {
    const current = await findUserById(db, userId);
    if (!current) throw unauthenticated();
    await loginAttempts.confirmPassword(current, input.currentPassword, client.ip);
    if (isCommonPassword(input.newPassword)) {
      throw new AppError(400, 'PASSWORD_TOO_COMMON', authMessages.PASSWORD_TOO_COMMON);
    }
    const passwordHash = await passwordHasher.hash(input.newPassword);
    const result = await db.transaction(async (tx) => {
      const user = await updateUserPasswordHash(tx, userId, passwordHash, clock());
      if (!user) throw unauthenticated();
      const revokedSessionIds = await sessions.revokeAll(userId, tx);
      const { token: sessionToken } = await sessions.create(userId, client, tx);
      return { sessionToken, revokedSessionIds, body: { user: toUserProfile(user) } };
    });
    realtime.disconnectSessions(result.revokedSessionIds);
    return { sessionToken: result.sessionToken, body: result.body };
  };

  return { updateProfile, changePassword };
};

export type ProfileService = ReturnType<typeof createProfileService>;
