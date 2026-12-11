import { SessionAwareAdapter } from 'socket.io-adapter';
import { SOCKET_RECOVERY_WINDOW_MS } from '../config/limits.js';
import type { Clock } from '../lib/clock.js';
import { organizationRoom } from './contracts.js';

interface RecoverableSession {
  rooms: readonly string[];
  data?: unknown;
}

interface Subject {
  userId: unknown;
  sessionId: unknown;
  inOrganization: (organizationId: string) => boolean;
}

type NewRevocation =
  | { kind: 'member'; userId: string; organizationId: string }
  | { kind: 'organization'; organizationId: string }
  | { kind: 'session'; sessionId: string };

type Revocation = NewRevocation & { at: number; sequence: number };

export interface RecoveryGuard {
  revokeMember(userId: string, organizationId: string): void;
  revokeOrganization(organizationId: string): void;
  revokeSessions(sessionIds: readonly string[]): void;
  blocks(session: RecoverableSession | null): boolean;
  mark(): number;
  revokedSince(
    mark: number,
    member: { userId: string; sessionId: string; organizationId: string },
  ): boolean;
}

const identityOf = (data: unknown): { userId: unknown; sessionId: unknown } => {
  const auth: unknown =
    typeof data === 'object' && data !== null ? Reflect.get(data, 'auth') : null;
  if (typeof auth !== 'object' || auth === null) return { userId: undefined, sessionId: undefined };
  return { userId: Reflect.get(auth, 'userId'), sessionId: Reflect.get(auth, 'sessionId') };
};

const affects = (revocation: Revocation, subject: Subject): boolean => {
  switch (revocation.kind) {
    case 'member':
      return (
        subject.userId === revocation.userId && subject.inOrganization(revocation.organizationId)
      );
    case 'organization':
      return subject.inOrganization(revocation.organizationId);
    case 'session':
      return subject.sessionId === revocation.sessionId;
  }
};

export const createRecoveryGuard = (clock: Clock): RecoveryGuard => {
  let revocations: Revocation[] = [];
  let sequence = 0;

  const record = (revocation: NewRevocation): void => {
    const now = clock().getTime();
    revocations = revocations.filter(({ at }) => now - at < SOCKET_RECOVERY_WINDOW_MS);
    sequence += 1;
    revocations.push({ ...revocation, at: now, sequence });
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
      if (session === null) return false;
      const now = clock().getTime();
      const { userId, sessionId } = identityOf(session.data);
      const subject: Subject = {
        userId,
        sessionId,
        inOrganization: (organizationId) =>
          session.rooms.includes(organizationRoom(organizationId)),
      };
      return revocations.some(
        (revocation) =>
          now - revocation.at < SOCKET_RECOVERY_WINDOW_MS && affects(revocation, subject),
      );
    },
    mark: () => sequence,
    revokedSince: (mark, member) =>
      revocations.some(
        (revocation) =>
          revocation.sequence > mark &&
          affects(revocation, {
            userId: member.userId,
            sessionId: member.sessionId,
            inOrganization: (organizationId) => organizationId === member.organizationId,
          }),
      ),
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
