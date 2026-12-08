import type { Database } from '../../database/client.js';
import type { JobHandler } from '../../jobs/index.js';
import { z } from '../../lib/zod.js';
import { purgeDeletedOrganization } from './organization-deletion.repository.js';

export const ORGANIZATION_PURGE_JOB = 'organization.purge';

const PurgePayloadSchema = z.object({ organizationId: z.uuid() });

export const createOrganizationPurgeHandler =
  (db: Database): JobHandler =>
  async (job) => {
    const { organizationId } = PurgePayloadSchema.parse(job.payload);
    await purgeDeletedOrganization(db, organizationId);
  };
