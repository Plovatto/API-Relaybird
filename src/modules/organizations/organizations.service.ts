import type { Database } from '../../database/client.js';
import { toOrganizationSummary } from '../auth/auth.service.js';
import {
  OrganizationParamsSchema,
  type OrganizationMembership,
  type OrganizationResponse,
} from './organizations.model.js';
import { findActiveMembership } from './organizations.repository.js';

export interface OrganizationsServiceDeps {
  db: Database;
}

export const createOrganizationsService = ({ db }: OrganizationsServiceDeps) => {
  const resolveMembership = async (
    organizationId: unknown,
    userId: string,
  ): Promise<OrganizationMembership | undefined> => {
    const parsed = OrganizationParamsSchema.shape.orgId.safeParse(organizationId);
    if (!parsed.success) return undefined;
    return findActiveMembership(db, parsed.data, userId);
  };

  const getOrganization = (membership: OrganizationMembership): OrganizationResponse =>
    toOrganizationSummary(membership.organization);

  return { resolveMembership, getOrganization };
};

export type OrganizationsService = ReturnType<typeof createOrganizationsService>;
