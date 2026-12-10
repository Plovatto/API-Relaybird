import { and, eq, lte } from 'drizzle-orm';
import type { Database } from '../../database/client.js';
import {
  organizations,
  visitors,
  widgetSettings,
  type NewVisitor,
} from '../../database/schema/index.js';
import { scoped } from '../../database/scoped.js';
import type { Locale } from '../../lib/app-error.js';

export interface StoredVisitorSession {
  visitorId: string;
  organizationId: string;
  locale: Locale;
  expiresAt: Date;
  lastSeenAt: Date;
  currentPublicKey: string | null;
  organizationDeleted: boolean;
}

export const insertVisitor = async (db: Database, visitor: NewVisitor): Promise<void> => {
  await db.insert(visitors).values(visitor);
};

export const findVisitorSessionByTokenHash = async (
  db: Database,
  tokenHash: string,
): Promise<StoredVisitorSession | undefined> => {
  const [row] = await db
    .select({
      visitorId: visitors.id,
      organizationId: visitors.organizationId,
      locale: visitors.locale,
      expiresAt: visitors.expiresAt,
      lastSeenAt: visitors.lastSeenAt,
      currentPublicKey: widgetSettings.publicKey,
      deletedAt: organizations.deletedAt,
    })
    .from(visitors)
    .innerJoin(organizations, eq(organizations.id, visitors.organizationId))
    .leftJoin(widgetSettings, eq(widgetSettings.organizationId, visitors.organizationId))
    .where(eq(visitors.tokenHash, tokenHash))
    .limit(1);
  if (!row) return undefined;
  const { deletedAt, ...session } = row;
  return { ...session, organizationDeleted: deletedAt !== null };
};

export interface VisitorRenewal {
  visitorId: string;
  now: Date;
  expiresAt: Date;
  seenBefore: Date;
}

export const renewVisitorSession = async (
  db: Database,
  { visitorId, now, expiresAt, seenBefore }: VisitorRenewal,
): Promise<boolean> => {
  const renewed = await db
    .update(visitors)
    .set({ lastSeenAt: now, expiresAt })
    .where(and(eq(visitors.id, visitorId), lte(visitors.lastSeenAt, seenBefore)))
    .returning({ id: visitors.id });
  return renewed.length > 0;
};

export interface VisitorContact {
  name: string;
  email: string;
  consentAt: Date;
}

export const saveVisitorContact = async (
  db: Database,
  organizationId: string,
  visitorId: string,
  contact: VisitorContact,
): Promise<void> => {
  await scoped(db, organizationId).update(visitors, contact, eq(visitors.id, visitorId));
};

export const updateVisitorOrigin = async (
  db: Database,
  organizationId: string,
  visitorId: string,
  origin: string,
): Promise<void> => {
  await scoped(db, organizationId).update(
    visitors,
    { lastOrigin: origin },
    eq(visitors.id, visitorId),
  );
};
