import type { Request, RequestHandler } from 'express';
import { AppError } from '../../lib/app-error.js';
import { messages } from '../../lib/messages.js';
import { StaffConversationsQuerySchema } from './staff-conversations.model.js';
import type { StaffConversationsService, StaffViewer } from './staff-conversations.service.js';

export interface StaffConversationsControllerDeps {
  service: StaffConversationsService;
}

const viewerOf = (req: Request): StaffViewer => {
  if (!req.membership) {
    throw new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);
  }
  return {
    organizationId: req.membership.organization.id,
    membershipId: req.membership.membershipId,
  };
};

export const createStaffConversationsController = ({
  service,
}: StaffConversationsControllerDeps) => {
  const list: RequestHandler = async (req, res) => {
    const viewer = viewerOf(req);
    const query = StaffConversationsQuerySchema.parse(req.query);
    res.json(await service.list(viewer, query));
  };

  const counts: RequestHandler = async (req, res) => {
    res.json(await service.counts(viewerOf(req)));
  };

  return { list, counts };
};
