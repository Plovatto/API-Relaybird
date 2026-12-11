import {
  ACCOUNT_EXPORT_AUDIT_EVENT_LIMIT,
  ACCOUNT_EXPORT_FORMAT,
  ACCOUNT_EXPORT_RATE_LIMIT,
  ACCOUNT_EXPORT_SESSION_LIMIT,
  ACCOUNT_EXPORT_VERSION,
} from '../../config/account-export.js';
import type { Database } from '../../database/client.js';
import { AppError } from '../../lib/app-error.js';
import type { Clock } from '../../lib/clock.js';
import { messages } from '../../lib/messages.js';
import { createKeyedEventLimiter } from '../../sockets/event-limiter.js';
import type { AccountExport } from './account-export.model.js';
import {
  countExportAgentMessages,
  countExportRecoveryCodes,
  findExportUser,
  listExportAuditEvents,
  listExportMemberships,
  listExportSessions,
} from './account-export.repository.js';

export interface AccountExportServiceDeps {
  db: Database;
  clock: Clock;
}

const iso = (date: Date): string => date.toISOString();

export const createAccountExportService = ({ db, clock }: AccountExportServiceDeps) => {
  const limiter = createKeyedEventLimiter(ACCOUNT_EXPORT_RATE_LIMIT, clock);

  const buildExport = async (userId: string, sessionId: string): Promise<AccountExport> => {
    if (!limiter.allow(userId)) {
      throw new AppError(429, 'RATE_LIMITED', messages.RATE_LIMITED, {
        retryAfterSeconds: limiter.retryAfterSeconds(userId),
      });
    }
    const user = await findExportUser(db, userId);
    if (!user) throw new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);
    const [memberships, sessions, recoveryCodes, auditEvents, agentMessages] = await Promise.all([
      listExportMemberships(db, userId),
      listExportSessions(db, userId, ACCOUNT_EXPORT_SESSION_LIMIT),
      countExportRecoveryCodes(db, userId),
      listExportAuditEvents(db, userId, ACCOUNT_EXPORT_AUDIT_EVENT_LIMIT),
      countExportAgentMessages(db, userId),
    ]);
    return {
      format: ACCOUNT_EXPORT_FORMAT,
      version: ACCOUNT_EXPORT_VERSION,
      exportedAt: iso(clock()),
      user: { ...user, createdAt: iso(user.createdAt) },
      memberships: memberships.map((row) => ({
        ...row,
        joinedAt: iso(row.joinedAt),
        lastSeenAt: row.lastSeenAt ? iso(row.lastSeenAt) : null,
      })),
      sessions: sessions.map((row) => ({
        ...row,
        createdAt: iso(row.createdAt),
        lastUsedAt: iso(row.lastUsedAt),
        expiresAt: iso(row.expiresAt),
        revokedAt: row.revokedAt ? iso(row.revokedAt) : null,
        current: row.id === sessionId,
      })),
      recoveryCodes,
      auditEvents: auditEvents.map((row) => ({ ...row, createdAt: iso(row.createdAt) })),
      agentMessages,
    };
  };

  return { buildExport };
};

export type AccountExportService = ReturnType<typeof createAccountExportService>;
