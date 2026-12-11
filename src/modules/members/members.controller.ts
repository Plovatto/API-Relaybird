import type { Request, RequestHandler } from 'express';
import { AppError } from '../../lib/app-error.js';
import { messages } from '../../lib/messages.js';
import { getAuth } from '../../middleware/authenticate.js';
import { z } from '../../lib/zod.js';
import {
  UpdateMemberRoleBodySchema,
  UpdateOwnDisplayNameBodySchema,
  type MemberActor,
} from './members.model.js';
import type { MembersService } from './members.service.js';

export interface MembersControllerDeps {
  service: MembersService;
}

const notFound = () => new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);

const actorOf = (req: Request): MemberActor => {
  if (!req.membership) throw notFound();
  return {
    userId: getAuth(req).userId,
    membershipId: req.membership.membershipId,
    role: req.membership.role,
    organizationId: req.membership.organization.id,
    ip: req.ip,
  };
};

const memberIdOf = (req: Request): string => {
  const parsed = z.uuid().safeParse(req.params['memberId']);
  if (!parsed.success) throw notFound();
  return parsed.data;
};

export const createMembersController = ({ service }: MembersControllerDeps) => {
  const list: RequestHandler = async (req, res) => {
    res.json(await service.list(actorOf(req).organizationId));
  };

  const update: RequestHandler = async (req, res) => {
    const actor = actorOf(req);
    const memberId = memberIdOf(req);
    const { role } = UpdateMemberRoleBodySchema.parse(req.body);
    res.json(await service.changeRole(actor, memberId, role));
  };

  const remove: RequestHandler = async (req, res) => {
    await service.remove(actorOf(req), memberIdOf(req));
    res.status(204).end();
  };

  const leave: RequestHandler = async (req, res) => {
    await service.leave(actorOf(req));
    res.status(204).end();
  };

  const renameSelf: RequestHandler = async (req, res) => {
    const { displayName } = UpdateOwnDisplayNameBodySchema.parse(req.body);
    res.json(await service.renameSelf(actorOf(req), displayName));
  };

  return { list, update, remove, leave, renameSelf };
};
