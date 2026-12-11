import type { Database } from '../../database/client.js';
import type { Clock } from '../../lib/clock.js';
import { getUsage, usagePeriod } from '../assistant/index.js';
import { sumDocumentTotals } from '../documents/index.js';
import { countSeatsInUse } from '../invites/index.js';
import { countWebhookEndpoints } from '../webhooks/index.js';
import { buildBillingOverview, type BillingOrganization } from './billing-overview.js';
import type { BillingOverviewResponse } from './billing.model.js';

export interface BillingServiceDeps {
  db: Database;
  clock: Clock;
  billingConfigured: boolean;
}

export type BillingService = ReturnType<typeof createBillingService>;

export const createBillingService = ({ db, clock, billingConfigured }: BillingServiceDeps) => ({
  overview: async (
    organization: BillingOrganization & { id: string },
  ): Promise<BillingOverviewResponse> => {
    const now = clock();
    const [ai, totals, members, webhookEndpoints] = await Promise.all([
      getUsage(db, organization.id, now),
      sumDocumentTotals(db, organization.id),
      countSeatsInUse(db, organization.id, now),
      countWebhookEndpoints(db, organization.id),
    ]);
    return buildBillingOverview({
      organization,
      billingConfigured,
      now,
      usage: {
        aiReplies: { ...ai, period: usagePeriod(now) },
        documents: totals.documents,
        storageBytes: totals.storageBytes,
        chunks: totals.chunks,
        members,
        webhookEndpoints,
      },
    });
  },
});
