import type { RequestHandler } from 'express';
import { AppError } from '../../lib/app-error.js';
import { messages } from '../../lib/messages.js';
import type { InviteAcceptanceService } from './invite-acceptance.service.js';
import { invitesMessages } from './invites.messages.js';
import { InviteTokenParamsSchema } from './invites.model.js';

export interface InviteAcceptanceControllerDeps {
  service: InviteAcceptanceService;
}

const tokenOf = (params: unknown): string => {
  const parsed = InviteTokenParamsSchema.safeParse(params);
  if (!parsed.success) {
    throw new AppError(410, 'INVITE_INVALID', invitesMessages.INVITE_INVALID);
  }
  return parsed.data.token;
};

export const createInviteAcceptanceController = ({ service }: InviteAcceptanceControllerDeps) => {
  const preview: RequestHandler = async (req, res) => {
    res.json(await service.preview(tokenOf(req.params)));
  };

  const accept: RequestHandler = async (req, res) => {
    if (!req.auth) {
      throw new AppError(401, 'UNAUTHENTICATED', messages.UNAUTHENTICATED);
    }
    res.json(await service.accept({ userId: req.auth.userId, ip: req.ip }, tokenOf(req.params)));
  };

  return { preview, accept };
};
