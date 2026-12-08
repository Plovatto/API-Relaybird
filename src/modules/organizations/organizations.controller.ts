import type { Request, RequestHandler } from 'express';
import { AppError } from '../../lib/app-error.js';
import { messages } from '../../lib/messages.js';
import type { OrganizationMembership } from './organizations.model.js';
import type { OrganizationsService } from './organizations.service.js';

export interface OrganizationsControllerDeps {
  service: OrganizationsService;
}

const currentMembership = (req: Request): OrganizationMembership => {
  if (!req.membership) {
    throw new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);
  }
  return req.membership;
};

export const createOrganizationsController = ({ service }: OrganizationsControllerDeps) => {
  const get: RequestHandler = (req, res) => {
    res.json(service.getOrganization(currentMembership(req)));
  };

  return { get };
};
