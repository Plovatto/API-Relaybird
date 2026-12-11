import { SessionAwareAdapter } from 'socket.io-adapter';
import { SOCKET_RECOVERY_WINDOW_MS } from '../config/limits.js';
import type { Clock } from '../lib/clock.js';
import { organizationRoom } from './contracts.js';

interface RecoverableSession {
  rooms: readonly string[];
  data?: unknown;
}

type Revocation =
  | { kind: 'member'; userId: string; organizationId: string; at: number }
  | { kind: 'organization'; organizationId: string; at: number }
  | { kind: 'session'; sessionId: string; at: number };

type NewRevocation =
  | { kind: 'member'; userId: string; organizationId: string }
  | { kind: 'organization'; organizationId: string }
  | { kind: 'session'; sessionId: string };

export interface RecoveryGuard {
  revokeMember(userId: string, organizationId: string): void;
  revokeOrganization(organizationId: string): void;
  revokeSessions(sessionIds: readonly string[]): void;
  blocks(session: RecoverableSession): boolean;
}

const identityOf = (data: unknown): { userId: unknown; sessionId: unknown } => {
  const auth: unknown =
    typeof data === 'object' && data !== null ? Reflect.get(data, 'auth') : null;
  if (typeof auth !== 'object' || auth === null) return { userId: undefined, sessionId: undefined };
  return { userId: Reflect.get(auth, 'userId'), sessionId: Reflect.get(auth, 'sessionId') };
};

export const createRecoveryGuard = (clock: Clock): RecoveryGuard => {
  let revocations: Revocation[] = [];

  const prune = (now: number): void => {
    revocations = revocations.filter(({ at }) => now - at < SOCKET_RECOVERY_WINDOW_MS);
  };

  const record = (revocation: NewRevocation): void => {
    const now = clock().getTime();
    prune(now);
    revocations.push({ ...revocation, at: now });
  };

  const matches = (revocation: Revocation, session: RecoverableSession): boolean => {
    const { userId, sessionId } = identityOf(session.data);
    switch (revocation.kind) {
      case 'member':
        return (
          userId === revocation.userId &&
          session.rooms.includes(organizationRoom(revocation.organizationId))
        );
      case 'organization':
        return session.rooms.includes(organizationRoom(revocation.organizationId));
      case 'session':
        return sessionId === revocation.sessionId;
    }
  };

  return {
    revokeMember: (userId, organizationId) => {
      record({ kind: 'member', userId, organizationId });
    },
    revokeOrganization: (organizationId) => {
      record({ kind: 'organization', organizationId });
    },
    revokeSessions: (sessionIds) => {
      for (const sessionId of sessionIds) record({ kind: 'session', sessionId });
    },
    blocks: (session) => {
      prune(clock().getTime());
      return revocations.some((revocation) => matches(revocation, session));
    },
  };
};

type RestoredSession = Awaited<ReturnType<SessionAwareAdapter['restoreSession']>>;

const refusedSession = null as unknown as RestoredSession;

export const createRecoveryGuardAdapter = (guard: RecoveryGuard) =>
  class RecoveryGuardAdapter extends SessionAwareAdapter {
    override async restoreSession(
      ...args: Parameters<SessionAwareAdapter['restoreSession']>
    ): ReturnType<SessionAwareAdapter['restoreSession']> {
      const session = await super.restoreSession(...args);
      return guard.blocks(session) ? refusedSession : session;
    }
  };
