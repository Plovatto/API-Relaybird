import { v7 as uuidv7 } from 'uuid';
import type { Database } from '../../database/client.js';
import { AppError } from '../../lib/app-error.js';
import { messages } from '../../lib/messages.js';
import { insertWithUniqueSlug } from '../../lib/slug.js';
import { toOrganizationSummary } from '../auth/auth.service.js';
import { findUserById } from '../auth/auth.repository.js';
import { insertDefaultWidgetSettings } from '../widget/widget-settings.repository.js';
import { organizationsMessages } from './organizations.messages.js';
import {
  MAX_OWNED_ORGANIZATIONS,
  OrganizationParamsSchema,
  type CreateOrganizationBody,
  type UpdateOrganizationBody,
  type OrganizationMembership,
  type OrganizationResponse,
} from './organizations.model.js';
import {
  countOwnedOrganizations,
  findActiveMembership,
  insertMembership,
  insertOrganization,
  lockUserOrganizations,
  updateOrganization,
} from './organizations.repository.js';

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

  const createOrganization = async (
    userId: string,
    input: CreateOrganizationBody,
  ): Promise<OrganizationResponse> =>
    db.transaction(async (tx) => {
      const user = await findUserById(tx, userId);
      if (!user) {
        throw new AppError(401, 'UNAUTHENTICATED', messages.UNAUTHENTICATED);
      }
      await lockUserOrganizations(tx, userId);
      if ((await countOwnedOrganizations(tx, userId)) >= MAX_OWNED_ORGANIZATIONS) {
        throw new AppError(422, 'LIMIT_ORGANIZATIONS', organizationsMessages.LIMIT_ORGANIZATIONS);
      }
      const organization = await insertWithUniqueSlug(input.name, (slug) =>
        insertOrganization(tx, {
          id: uuidv7(),
          name: input.name,
          slug,
          defaultLocale: user.locale,
        }),
      );
      await insertMembership(tx, {
        id: uuidv7(),
        organizationId: organization.id,
        userId,
        role: 'owner',
      });
      await insertDefaultWidgetSettings(tx, organization.id);
      return toOrganizationSummary(organization);
    });

  const updateSettings = async (
    membership: OrganizationMembership,
    changes: UpdateOrganizationBody,
  ): Promise<OrganizationResponse> => {
    const updated = await updateOrganization(db, membership.organization.id, changes);
    if (!updated) {
      throw new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);
    }
    return toOrganizationSummary(updated);
  };

  return { resolveMembership, getOrganization, createOrganization, updateSettings };
};

export type OrganizationsService = ReturnType<typeof createOrganizationsService>;
