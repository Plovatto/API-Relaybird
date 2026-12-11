import type { Request, RequestHandler } from 'express';
import { AppError } from '../../lib/app-error.js';
import { messages } from '../../lib/messages.js';
import { idParamOf, organizationOf } from '../../middleware/org-request.js';
import {
  CreateWebhookBodySchema,
  UpdateWebhookBodySchema,
  type WebhookActor,
} from './webhook-endpoints.model.js';
import type { WebhookEndpointsService } from './webhook-endpoints.service.js';

export interface WebhookEndpointsControllerDeps {
  service: WebhookEndpointsService;
}

const actorOf = (req: Request): WebhookActor => {
  if (!req.membership || !req.auth) throw new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);
  return {
    userId: req.auth.userId,
    membershipId: req.membership.membershipId,
    organization: req.membership.organization,
    ip: req.ip,
  };
};

export const createWebhookEndpointsController = ({ service }: WebhookEndpointsControllerDeps) => {
  const list: RequestHandler = async (req, res) => {
    res.json(await service.list(organizationOf(req).id));
  };

  const get: RequestHandler = async (req, res) => {
    res.json(await service.get(organizationOf(req).id, idParamOf(req)));
  };

  const create: RequestHandler = async (req, res) => {
    const actor = actorOf(req);
    res.status(201).json(await service.create(actor, CreateWebhookBodySchema.parse(req.body)));
  };

  const update: RequestHandler = async (req, res) => {
    const actor = actorOf(req);
    const endpointId = idParamOf(req);
    res.json(await service.update(actor, endpointId, UpdateWebhookBodySchema.parse(req.body)));
  };

  const remove: RequestHandler = async (req, res) => {
    const actor = actorOf(req);
    await service.remove(actor, idParamOf(req));
    res.status(204).end();
  };

  const rotateSecret: RequestHandler = async (req, res) => {
    const actor = actorOf(req);
    res.json(await service.rotateSecret(actor, idParamOf(req)));
  };

  return { list, get, create, update, remove, rotateSecret };
};
