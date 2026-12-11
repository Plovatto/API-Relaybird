import type { RequestHandler } from 'express';
import { AppError } from '../../lib/app-error.js';
import { messages } from '../../lib/messages.js';
import { idParamOf, organizationOf } from '../../middleware/org-request.js';
import { StaffMessageBodySchema } from './staff-messages.model.js';
import type { StaffMessagesService } from './staff-messages.service.js';

export interface StaffMessagesControllerDeps {
  service: StaffMessagesService;
}

export const createStaffMessagesController = ({ service }: StaffMessagesControllerDeps) => {
  const send: RequestHandler = async (req, res) => {
    if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', messages.UNAUTHENTICATED);
    const message = StaffMessageBodySchema.parse(req.body);
    res.status(201).json(
      await service.send({
        organizationId: organizationOf(req).id,
        conversationId: idParamOf(req),
        userId: req.auth.userId,
        message,
      }),
    );
  };

  return { send };
};
