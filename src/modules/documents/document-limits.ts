import { limitsFor } from '../../config/plans.js';
import type { Database } from '../../database/client.js';
import type { Organization } from '../../database/schema/index.js';
import { AppError } from '../../lib/app-error.js';
import { messages } from '../../lib/messages.js';
import { sumDocumentTotals } from './documents.repository.js';

export type PlanResource = 'documents' | 'storageBytes' | 'chunks' | 'faqEntries';

export interface PlanLimitChange {
  addedDocuments: number;
  addedBytes: number;
}

export const planLimitReached = (resource: PlanResource, limit: number, used: number): AppError =>
  new AppError(422, 'PLAN_LIMIT_REACHED', messages.PLAN_LIMIT_REACHED, { resource, limit, used });

export const assertWithinPlanLimits = async (
  db: Database,
  organization: Pick<Organization, 'id' | 'plan'>,
  { addedDocuments, addedBytes }: PlanLimitChange,
): Promise<void> => {
  const totals = await sumDocumentTotals(db, organization.id);
  const limits = limitsFor(organization.plan);

  if (addedDocuments > 0 && totals.documents + addedDocuments > limits.documents) {
    throw planLimitReached('documents', limits.documents, totals.documents);
  }
  if (addedBytes > 0 && totals.storageBytes + addedBytes > limits.storageBytes) {
    throw planLimitReached('storageBytes', limits.storageBytes, totals.storageBytes);
  }
  if (addedDocuments > 0 && totals.chunks >= limits.chunks) {
    throw planLimitReached('chunks', limits.chunks, totals.chunks);
  }
};
