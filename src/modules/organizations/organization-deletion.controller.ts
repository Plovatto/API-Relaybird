import type { Request, RequestHandler } from 'express';
import { AppError } from '../../lib/app-error.js';
import { messages } from '../../lib/messages.js';
import { getAuth } from '../../middleware/authenticate.js';
import { DeleteOrganizationBodySchema } from './organization-deletion.model.js';
import type { OrganizationDeletionService } from './organization-deletion.service.js';
import type { OrganizationMembership } from './organizations.model.js';

export interface OrganizationDeletionControllerDeps {
  deletion: OrganizationDeletionService;
}

const currentMembership = (req: Request): OrganizationMembership => {
  if (!req.membership) {
    throw new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);
  }
  return req.membership;
};

export const createOrganizationDeletionController = ({
  deletion,
}: OrganizationDeletionControllerDeps) => {
  const remove: RequestHandler = async (req, res) => {
    const input = DeleteOrganizationBodySchema.parse(req.body);
    await deletion.deleteOrganization(currentMembership(req), getAuth(req).userId, input, req.ip);
    res.status(204).end();
  };

  return { remove };
};
