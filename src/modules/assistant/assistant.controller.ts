import type { Request, RequestHandler } from 'express';
import { AppError } from '../../lib/app-error.js';
import { messages } from '../../lib/messages.js';
import { AssistantSettingsSchema, PlaygroundBodySchema } from './assistant.model.js';
import type { AssistantService } from './assistant.service.js';
import type { PlaygroundService } from './playground.service.js';

export interface AssistantControllerDeps {
  service: AssistantService;
  playground: PlaygroundService;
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

export const createAssistantController = ({ service, playground }: AssistantControllerDeps) => {
  const get: RequestHandler = async (req, res) => {
    res.json(await service.get(organizationIdOf(req)));
  };

  const update: RequestHandler = async (req, res) => {
    const actor = actorOf(req);
    res.json(await service.update(actor, AssistantSettingsSchema.parse(req.body)));
  };

  const ask: RequestHandler = async (req, res) => {
    res.json(await playground.ask(organizationIdOf(req), PlaygroundBodySchema.parse(req.body)));
  };

  return { get, update, ask };
};
