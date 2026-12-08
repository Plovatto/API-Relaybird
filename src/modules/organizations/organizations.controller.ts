import type { Request, RequestHandler } from 'express';
import { AppError } from '../../lib/app-error.js';
import { messages } from '../../lib/messages.js';
import { getAuth } from '../../middleware/authenticate.js';
import {
  CreateOrganizationBodySchema,
  UpdateOrganizationBodySchema,
  type OrganizationMembership,
} from './organizations.model.js';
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

  const create: RequestHandler = async (req, res) => {
    const body = CreateOrganizationBodySchema.parse(req.body);
    res.status(201).json(await service.createOrganization(getAuth(req).userId, body));
  };

  const update: RequestHandler = async (req, res) => {
    const body = UpdateOrganizationBodySchema.parse(req.body);
    res.json(await service.updateSettings(currentMembership(req), body));
  };

  return { get, create, update };
};
