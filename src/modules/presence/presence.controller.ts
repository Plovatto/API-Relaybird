import type { RequestHandler } from 'express';
import { AppError } from '../../lib/app-error.js';
import { messages } from '../../lib/messages.js';
import type { PresenceService } from './presence.service.js';

export interface PresenceControllerDeps {
  service: Pick<PresenceService, 'list'>;
}

export const createPresenceController = ({ service }: PresenceControllerDeps) => {
  const list: RequestHandler = async (req, res) => {
    if (!req.membership) throw new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);
    res.json(await service.list(req.membership.organization.id));
  };

  return { list };
};
