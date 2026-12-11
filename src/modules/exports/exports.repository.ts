import { and, asc, eq, gt, gte, inArray, lt, ne } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import {
  conversations,
  exports,
  memberships,
  messages,
  organizations,
  users,
  visitors,
  type ExportRow,
  type NewExportRow,
} from '../../database/schema/index.js';
import { scoped, type ScopedChanges } from '../../database/scoped.js';

export const insertExport = async (
  db: Database,
  organizationId: string,
  row: Omit<NewExportRow, 'organizationId'>,
): Promise<ExportRow> => {
  const [inserted] = await scoped(db, organizationId).insert(exports, [row]);
  if (!inserted) throw new Error('export insert returned no row');
  return inserted;
};

export const findExport = async (
  db: Database,
  organizationId: string,
  id: string,
): Promise<ExportRow | undefined> => {
  const [row] = await scoped(db, organizationId).select(exports, eq(exports.id, id));
  return row;
};

export const updateExport = async (
  db: Database,
  organizationId: string,
  id: string,
  changes: ScopedChanges<typeof exports>,
): Promise<ExportRow | undefined> => {
  const [row] = await scoped(db, organizationId).update(exports, changes, eq(exports.id, id));
  return row;
};

export const listExportsSince = async (
  db: Database,
  organizationId: string,
  since: Date,
): Promise<ExportRow[]> =>
  scoped(db, organizationId).select(exports, gte(exports.createdAt, since));

export interface ExportOrganization {
  timezone: string;
  isDemo: boolean;
}

export const findExportOrganization = async (
  db: Database,
  organizationId: string,
): Promise<ExportOrganization | undefined> => {
  const [row] = await db
    .select({ timezone: organizations.timezone, isDemo: organizations.isDemo })
    .from(organizations)
    .where(eq(organizations.id, organizationId));
  return row;
};

export interface ExportConversationRow {
  id: string;
  createdAt: Date;
  status: string;
  closedBy: string | null;
  handoffReason: string | null;
  locale: string;
  pageUrl: string | null;
  visitorName: string | null;
  visitorEmail: string | null;
}

export const listConversationBatch = (
  db: Database,
  organizationId: string,
  period: { start: Date; end: Date },
  afterId: string | undefined,
  limit: number,
): Promise<ExportConversationRow[]> =>
  db
    .select({
      id: conversations.id,
      createdAt: conversations.createdAt,
      status: conversations.status,
      closedBy: conversations.closedBy,
      handoffReason: conversations.handoffReason,
      locale: conversations.locale,
      pageUrl: conversations.pageUrl,
      visitorName: visitors.name,
      visitorEmail: visitors.email,
    })
    .from(conversations)
    .innerJoin(visitors, eq(visitors.id, conversations.visitorId))
    .where(
      scoped(db, organizationId).within(
        conversations,
        and(
          gte(conversations.createdAt, period.start),
          lt(conversations.createdAt, period.end),
          afterId === undefined ? undefined : gt(conversations.id, afterId),
        ),
      ),
    )
    .orderBy(asc(conversations.id))
    .limit(limit);

export interface ExportMessageRow {
  id: string;
  conversationId: string;
  createdAt: Date;
  authorType: string;
  authorMembershipId: string | null;
  isInternalNote: boolean;
  content: string;
}

export const listFinalMessages = (
  db: Database,
  organizationId: string,
  conversationIds: string[],
): Promise<ExportMessageRow[]> =>
  db
    .select({
      id: messages.id,
      conversationId: messages.conversationId,
      createdAt: messages.createdAt,
      authorType: messages.authorType,
      authorMembershipId: messages.authorMembershipId,
      isInternalNote: messages.isInternalNote,
      content: messages.content,
    })
    .from(messages)
    .where(
      scoped(db, organizationId).within(
        messages,
        and(inArray(messages.conversationId, conversationIds), ne(messages.status, 'streaming')),
      ),
    )
    .orderBy(asc(messages.createdAt), asc(messages.id));

export const listMemberNames = async (
  db: Database,
  organizationId: string,
  membershipIds: string[],
): Promise<Map<string, string>> => {
  if (membershipIds.length === 0) return new Map();
  const rows = await db
    .select({ id: memberships.id, displayName: memberships.displayName, name: users.name })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(scoped(db, organizationId).within(memberships, inArray(memberships.id, membershipIds)));
  return new Map(rows.map((row) => [row.id, row.displayName ?? row.name]));
};
