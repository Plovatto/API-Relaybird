import type { Request, RequestHandler } from 'express';
import { VISITOR_TOKEN } from '../../config/widget.js';
import type { Database } from '../../database/client.js';
import { AppError, type Locale } from '../../lib/app-error.js';
import type { Clock } from '../../lib/clock.js';
import { hashToken, isVisitorToken } from '../../lib/tokens.js';
import { widgetPublicMessages } from './widget-public.messages.js';
import { findVisitorSessionByTokenHash, renewVisitorSession } from './visitor.repository.js';

export const VISITOR_KEY_HEADER = 'X-Relaybird-Key';

export interface VisitorContext {
  visitorId: string;
  organizationId: string;
  locale: Locale;
}

export interface ResolveVisitorInput {
  token: string | undefined;
  publicKey: string | undefined;
  now: Date;
}

export type ResolveVisitor = (input: ResolveVisitorInput) => Promise<VisitorContext>;

declare module 'express-serve-static-core' {
  interface Request {
    visitor?: VisitorContext;
  }
}

const sessionInvalid = () =>
  new AppError(401, 'VISITOR_SESSION_INVALID', widgetPublicMessages.VISITOR_SESSION_INVALID);

const widgetDisabled = () =>
  new AppError(404, 'WIDGET_DISABLED', widgetPublicMessages.WIDGET_DISABLED);

export const createVisitorResolver =
  (db: Database): ResolveVisitor =>
  async ({ token, publicKey, now }) => {
    if (!isVisitorToken(token)) throw sessionInvalid();
    const session = await findVisitorSessionByTokenHash(db, hashToken(token));
    if (!session || session.expiresAt.getTime() <= now.getTime()) throw sessionInvalid();
    if (
      session.organizationDeleted ||
      session.currentPublicKey === null ||
      session.currentPublicKey !== publicKey
    ) {
      throw widgetDisabled();
    }
    await renewVisitorSession(db, {
      visitorId: session.visitorId,
      now,
      expiresAt: new Date(now.getTime() + VISITOR_TOKEN.ttlMs),
      seenBefore: new Date(now.getTime() - VISITOR_TOKEN.renewalIntervalMs),
    });
    return {
      visitorId: session.visitorId,
      organizationId: session.organizationId,
      locale: session.locale,
    };
  };

const bearerToken = (req: Request): string | undefined => {
  const [scheme, value, ...extra] = (req.get('authorization') ?? '').split(' ');
  return scheme?.toLowerCase() === 'bearer' && extra.length === 0 ? value : undefined;
};

export interface VisitorAuth {
  resolveVisitor: ResolveVisitor;
  requireVisitor: RequestHandler;
}

export const createVisitorAuth = ({ db, clock }: { db: Database; clock: Clock }): VisitorAuth => {
  const resolveVisitor = createVisitorResolver(db);

  const requireVisitor: RequestHandler = async (req, _res, next) => {
    req.visitor = await resolveVisitor({
      token: bearerToken(req),
      publicKey: req.get(VISITOR_KEY_HEADER),
      now: clock(),
    });
    next();
  };

  return { resolveVisitor, requireVisitor };
};

export const getVisitor = (req: Request): VisitorContext => {
  if (!req.visitor) throw sessionInvalid();
  return req.visitor;
};
