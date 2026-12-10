import { ipKeyGenerator } from 'express-rate-limit';
import {
  DEMO_VISITOR_DAILY_MESSAGE_LIMIT,
  VISITOR_DAILY_MESSAGE_LIMIT,
  VISITOR_IP_ORGANIZATION_RATE_LIMIT,
} from '../../config/widget.js';
import type { Database } from '../../database/client.js';
import { AppError } from '../../lib/app-error.js';
import type { Clock } from '../../lib/clock.js';
import { messages } from '../../lib/messages.js';
import { createKeyedEventLimiter } from '../../sockets/event-limiter.js';
import { countVisitorMessagesSince, isDemoOrganization } from './visitor-limits.repository.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface VisitorMessageLimitsDeps {
  db: Database;
  clock: Clock;
}

export interface VisitorMessageSender {
  organizationId: string;
  visitorId: string;
  address: string | undefined;
}

export const rateLimited = (retryAfterSeconds: number): AppError =>
  new AppError(429, 'RATE_LIMITED', messages.RATE_LIMITED, { retryAfterSeconds });

export const createVisitorMessageLimits = ({ db, clock }: VisitorMessageLimitsDeps) => {
  const perIpAndOrganization = createKeyedEventLimiter(VISITOR_IP_ORGANIZATION_RATE_LIMIT, clock);

  const assertAllowed = async ({
    organizationId,
    visitorId,
    address,
  }: VisitorMessageSender): Promise<void> => {
    const now = clock().getTime();
    const dayStart = now - (now % DAY_MS);
    const limit = (await isDemoOrganization(db, organizationId))
      ? DEMO_VISITOR_DAILY_MESSAGE_LIMIT
      : VISITOR_DAILY_MESSAGE_LIMIT;
    const used = await countVisitorMessagesSince(
      db,
      organizationId,
      visitorId,
      new Date(dayStart),
    );
    if (used >= limit) throw rateLimited(Math.max(1, Math.ceil((dayStart + DAY_MS - now) / 1000)));
    const key = `${ipKeyGenerator(address ?? 'unknown')}|${organizationId}`;
    if (!perIpAndOrganization.allow(key)) {
      throw rateLimited(perIpAndOrganization.retryAfterSeconds(key));
    }
  };

  return { assertAllowed };
};

export type VisitorMessageLimits = ReturnType<typeof createVisitorMessageLimits>;
