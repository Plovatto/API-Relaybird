import type { RequestHandler } from 'express';
import { getAuth } from '../../middleware/authenticate.js';
import { idParamOf, organizationOf } from '../../middleware/org-request.js';
import type { ConversationDeletionService } from './conversation-deletion.service.js';

export interface ConversationDeletionControllerDeps {
  service: ConversationDeletionService;
}

export const createConversationDeletionController = ({
  service,
}: ConversationDeletionControllerDeps) => {
  const remove: RequestHandler = async (req, res) => {
    await service.remove(organizationOf(req).id, idParamOf(req), {
      userId: getAuth(req).userId,
      ip: req.ip,
    });
    res.status(204).end();
  };

  return { remove };
};
