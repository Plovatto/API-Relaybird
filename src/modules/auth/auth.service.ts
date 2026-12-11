import { v7 as uuidv7 } from 'uuid';
import type { AuditService } from '../audit/index.js';
import { DEMO_ACCOUNT_EMAIL } from '../../config/demo.js';
import { permissionsFor } from '../../config/permissions.js';
import type { Database } from '../../database/client.js';
import type { Organization, User } from '../../database/schema/index.js';
import { AppError, type Locale } from '../../lib/app-error.js';
import { isCommonPassword } from '../../lib/common-passwords.js';
import { messages } from '../../lib/messages.js';
import type { PasswordHasher } from '../../lib/password.js';
import { insertWithUniqueSlug } from '../../lib/slug.js';
import { noopRealtimeHub, type RealtimeHub } from '../../sockets/realtime-hub.js';
import {
  formatRecoveryCode,
  generateRecoveryCodes,
  type RecoveryCodeHasher,
} from '../../lib/tokens.js';
import {
  ORGANIZATION_NAME_MAX_LENGTH,
  type AuthContext,
  type ClientContext,
  type DemoLoginResponse,
  type LoginBody,
  type LoginResponse,
  type MeResponse,
  type OrganizationSummary,
  type SignupBody,
  type SignupResponse,
  type UserProfile,
} from './auth.model.js';
import { authMessages } from './auth.messages.js';
import {
  insertRecoveryCodes,
  findUserById,
  insertUser,
  findActiveUserByEmail,
  findDemoOrganizationId,
  listMembershipsWithOrganizations,
} from './auth.repository.js';
import { insertMembership, insertOrganization } from '../organizations/organizations.repository.js';
import { insertDefaultWidgetSettings } from '../widget/widget-settings.repository.js';
import type { LoginAttempts } from './login-attempts.service.js';
import type { SessionService } from './session.service.js';

export interface AuthServiceDeps {
  db: Database;
  passwordHasher: PasswordHasher;
  recoveryCodeHasher: RecoveryCodeHasher;
  sessions: SessionService;
  loginAttempts: LoginAttempts;
  audit: AuditService;
  demoEnabled?: boolean;
  realtime?: RealtimeHub;
}

export interface DemoLoginResult {
  body: DemoLoginResponse;
  sessionToken: string;
}

export interface SignupContext extends ClientContext {
  locale: Locale;
}

export interface LoginResult {
  body: LoginResponse;
  sessionToken: string;
}

export interface SignupResult {
  body: SignupResponse;
  sessionToken: string;
}

export const toUserProfile = (user: User): UserProfile => ({
  id: user.id,
  email: user.email,
  name: user.name,
  locale: user.locale,
  theme: user.theme,
  isDemo: user.isDemo,
});

export const toOrganizationSummary = (organization: Organization): OrganizationSummary => ({
  id: organization.id,
  name: organization.name,
  slug: organization.slug,
  timezone: organization.timezone,
  defaultLocale: organization.defaultLocale,
  plan: organization.plan,
  isDemo: organization.isDemo,
});

export const createAuthService = ({
  db,
  passwordHasher,
  recoveryCodeHasher,
  sessions,
  loginAttempts,
  audit,
  demoEnabled = false,
  realtime = noopRealtimeHub,
}: AuthServiceDeps) => {
  const signup = async (input: SignupBody, context: SignupContext): Promise<SignupResult> => {
    if (isCommonPassword(input.password)) {
      throw new AppError(400, 'PASSWORD_TOO_COMMON', authMessages.PASSWORD_TOO_COMMON);
    }
    const passwordHash = await passwordHasher.hash(input.password);
    const codes = generateRecoveryCodes();

    return db.transaction(async (tx) => {
      const user = await insertUser(tx, {
        id: uuidv7(),
        email: input.email,
        name: input.name,
        passwordHash,
        locale: context.locale,
      });
      if (!user) {
        throw new AppError(409, 'EMAIL_TAKEN', authMessages.EMAIL_TAKEN);
      }
      const organizationName =
        input.organizationName ?? input.name.slice(0, ORGANIZATION_NAME_MAX_LENGTH);
      const organization = await insertWithUniqueSlug(organizationName, (slug) =>
        insertOrganization(tx, {
          id: uuidv7(),
          name: organizationName,
          slug,
          defaultLocale: context.locale,
        }),
      );
      await insertMembership(tx, {
        id: uuidv7(),
        organizationId: organization.id,
        userId: user.id,
        role: 'owner',
      });
      await insertDefaultWidgetSettings(tx, organization.id);
      await insertRecoveryCodes(
        tx,
        codes.map((code) => ({
          id: uuidv7(),
          userId: user.id,
          codeHash: recoveryCodeHasher.hash(code),
        })),
      );
      const { token: sessionToken } = await sessions.create(user.id, context, tx);
      return {
        sessionToken,
        body: {
          user: toUserProfile(user),
          organization: toOrganizationSummary(organization),
          recoveryCodes: codes.map(formatRecoveryCode),
        },
      };
    });
  };

  const startLoginSession = async (
    user: User,
    context: ClientContext,
    metadata?: Record<string, unknown>,
  ): Promise<string> => {
    const { token, evictedSessionIds } = await db.transaction(async (tx) => {
      const created = await sessions.create(user.id, context, tx);
      await audit.recordForUser(tx, user.id, {
        type: 'auth.login',
        actorUserId: user.id,
        ...(metadata ? { metadata } : {}),
        ...(context.ip ? { ip: context.ip } : {}),
      });
      return created;
    });
    realtime.disconnectSessions(evictedSessionIds);
    return token;
  };

  const login = async (input: LoginBody, context: ClientContext): Promise<LoginResult> => {
    const found = await findActiveUserByEmail(db, input.email);
    const user = found?.isDemo ? undefined : found;
    try {
      await loginAttempts.attempt({
        email: input.email,
        ip: context.ip,
        kind: 'login',
        password: input.password,
        passwordHash: user?.passwordHash,
      });
    } catch (error) {
      if (user && error instanceof AppError && error.code === 'INVALID_CREDENTIALS') {
        await audit.recordForUser(db, user.id, {
          type: 'auth.login_failed',
          actorUserId: user.id,
          ...(context.ip ? { ip: context.ip } : {}),
        });
      }
      throw error;
    }
    if (!user) {
      throw new AppError(401, 'INVALID_CREDENTIALS', authMessages.INVALID_CREDENTIALS);
    }
    const sessionToken = await startLoginSession(user, context);
    return { sessionToken, body: { user: toUserProfile(user) } };
  };

  const demoLogin = async (context: ClientContext): Promise<DemoLoginResult> => {
    const notFound = () => new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);
    if (!demoEnabled) throw notFound();
    const user = await findActiveUserByEmail(db, DEMO_ACCOUNT_EMAIL);
    const organizationId = user?.isDemo ? await findDemoOrganizationId(db, user.id) : undefined;
    if (!user || !organizationId) throw notFound();
    const sessionToken = await startLoginSession(user, context, { demo: true });
    return { sessionToken, body: { user: toUserProfile(user), organizationId } };
  };

  const logout = async (auth: AuthContext | undefined): Promise<void> => {
    if (auth) await sessions.revoke(auth.userId, auth.sessionId);
  };

  const getMe = async (userId: string): Promise<MeResponse> => {
    const user = await findUserById(db, userId);
    if (!user) {
      throw new AppError(401, 'UNAUTHENTICATED', messages.UNAUTHENTICATED);
    }
    const rows = await listMembershipsWithOrganizations(db, userId);
    return {
      user: toUserProfile(user),
      memberships: rows.map(({ organization, role, membershipId, displayName }) => ({
        membershipId,
        displayName,
        organization: toOrganizationSummary(organization),
        role,
        permissions: permissionsFor(role),
      })),
    };
  };

  return { signup, login, demoLogin, logout, getMe };
};

export type AuthService = ReturnType<typeof createAuthService>;
