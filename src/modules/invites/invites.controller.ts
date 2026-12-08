import type { Request, RequestHandler } from 'express';
import { AppError } from '../../lib/app-error.js';
import { messages } from '../../lib/messages.js';
import { CreateInviteBodySchema, InviteParamsSchema } from './invites.model.js';
import type { InviteActor, InvitesService } from './invites.service.js';

export interface InvitesControllerDeps {
  service: InvitesService;
}

const actorOf = (req: Request): InviteActor => {
  if (!req.membership || !req.auth) {
    throw new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);
  }
  return { userId: req.auth.userId, membership: req.membership, ip: req.ip };
};

export const createInvitesController = ({ service }: InvitesControllerDeps) => {
  const list: RequestHandler = async (req, res) => {
    res.json(await service.list(actorOf(req).membership.organization.id));
  };

  const create: RequestHandler = async (req, res) => {
    const body = CreateInviteBodySchema.parse(req.body);
    res.status(201).json(await service.create(actorOf(req), body));
  };

  const revoke: RequestHandler = async (req, res) => {
    const params = InviteParamsSchema.safeParse(req.params);
    if (!params.success) {
      throw new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);
    }
    await service.revoke(actorOf(req), params.data.id);
    res.status(204).end();
  };

  return { list, create, revoke };
};
