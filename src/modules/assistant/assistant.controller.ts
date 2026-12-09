import type { Request, RequestHandler } from 'express';
import { AppError } from '../../lib/app-error.js';
import { messages } from '../../lib/messages.js';
import { AssistantSettingsSchema } from './assistant.model.js';
import type { AssistantService } from './assistant.service.js';

export interface AssistantControllerDeps {
  service: AssistantService;
}

const notFound = () => new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);

const organizationIdOf = (req: Request): string => {
  if (!req.membership) throw notFound();
  return req.membership.organization.id;
};

const actorOf = (req: Request) => {
  if (!req.auth) throw notFound();
  return { userId: req.auth.userId, organizationId: organizationIdOf(req), ip: req.ip };
};

export const createAssistantController = ({ service }: AssistantControllerDeps) => {
  const get: RequestHandler = async (req, res) => {
    res.json(await service.get(organizationIdOf(req)));
  };

  const update: RequestHandler = async (req, res) => {
    const actor = actorOf(req);
    res.json(await service.update(actor, AssistantSettingsSchema.parse(req.body)));
  };

  return { get, update };
};
