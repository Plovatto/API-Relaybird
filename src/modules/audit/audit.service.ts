import { v7 as uuidv7 } from 'uuid';
import type { Database } from '../../database/client.js';
import type { Clock } from '../../lib/clock.js';
import { decodeCursor, toPage } from '../../lib/pagination.js';
import type {
  AuditEventInput,
  AuditEventResponse,
  AuditListResponse,
  AuditQuery,
  OrganizationAuditEventInput,
} from './audit.model.js';
import {
  insertAuditEvent,
  listActiveOrganizationIds,
  listAuditEvents,
  type AuditEventRow,
} from './audit.repository.js';

export interface AuditServiceDeps {
  clock: Clock;
}

const toResponse = ({ event, actorName, actorDeletedAt }: AuditEventRow): AuditEventResponse => ({
  id: event.id,
  type: event.type,
  actor:
    event.actorUserId && actorName !== null && actorDeletedAt === null
      ? { id: event.actorUserId, name: actorName }
      : null,
  targetType: event.targetType,
  targetId: event.targetId,
  metadata: event.metadata,
  ip: event.ip,
  createdAt: event.createdAt.toISOString(),
});

export const createAuditService = ({ clock }: AuditServiceDeps) => {
  const toRow = (input: AuditEventInput) => ({
    id: uuidv7(),
    actorUserId: input.actorUserId ?? null,
    type: input.type,
    targetType: input.targetType ?? null,
    targetId: input.targetId ?? null,
    metadata: input.metadata ?? {},
    ip: input.ip ?? null,
    createdAt: clock(),
  });

  const record = async (
    db: Database,
    { organizationId, ...input }: OrganizationAuditEventInput,
  ): Promise<void> => {
    await insertAuditEvent(db, organizationId, toRow(input));
  };

  const recordForUser = async (
    db: Database,
    userId: string,
    input: AuditEventInput,
  ): Promise<void> => {
    const organizationIds = await listActiveOrganizationIds(db, userId);
    for (const organizationId of organizationIds) {
      await insertAuditEvent(db, organizationId, toRow(input));
    }
  };

  const list = async (
    db: Database,
    organizationId: string,
    { type, from, to, cursor, limit }: AuditQuery,
  ): Promise<AuditListResponse> => {
    const rows = await listAuditEvents(db, organizationId, {
      type,
      from: from ? new Date(from) : undefined,
      to: to ? new Date(to) : undefined,
      cursor: cursor ? decodeCursor(cursor) : undefined,
      limit,
    });
    const page = toPage(rows, limit, ({ event }) => ({ createdAt: event.createdAt, id: event.id }));
    return { items: page.items.map(toResponse), nextCursor: page.nextCursor };
  };

  return { record, recordForUser, list };
};

export type AuditService = ReturnType<typeof createAuditService>;
