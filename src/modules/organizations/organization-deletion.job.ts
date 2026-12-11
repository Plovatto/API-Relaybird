import type { Logger } from 'pino';
import type { Database } from '../../database/client.js';
import type { JobHandler } from '../../jobs/index.js';
import { z } from '../../lib/zod.js';
import { organizationPrefix, type ObjectStorage } from '../../storage/index.js';
import {
  isOrganizationActive,
  purgeDeletedOrganization,
} from './organization-deletion.repository.js';

export const ORGANIZATION_PURGE_JOB = 'organization.purge';

const PurgePayloadSchema = z.object({ organizationId: z.uuid() });

export const createOrganizationPurgeHandler =
  (db: Database, storage: ObjectStorage, logger: Logger): JobHandler =>
  async (job) => {
    const { organizationId } = PurgePayloadSchema.parse(job.payload);
    if (await isOrganizationActive(db, organizationId)) return;
    await storage.deletePrefix(organizationPrefix(organizationId));
    await purgeDeletedOrganization(db, organizationId);
    logger.info({ organizationId }, 'organization.purged');
  };
