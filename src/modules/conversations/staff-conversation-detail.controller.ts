import type { RequestHandler } from 'express';
import { idParamOf, organizationOf } from '../../middleware/org-request.js';
import { StaffConversationMessagesQuerySchema } from './staff-conversation-detail.model.js';
import type { StaffConversationDetailService } from './staff-conversation-detail.service.js';

export interface StaffConversationDetailControllerDeps {
  service: StaffConversationDetailService;
}

export const createStaffConversationDetailController = ({
  service,
}: StaffConversationDetailControllerDeps) => {
  const detail: RequestHandler = async (req, res) => {
    res.json(await service.detail(organizationOf(req).id, idParamOf(req)));
  };

  const olderMessages: RequestHandler = async (req, res) => {
    const { limit, cursor } = StaffConversationMessagesQuerySchema.parse(req.query);
    res.json(await service.olderMessages(organizationOf(req).id, idParamOf(req), limit, cursor));
  };

  return { detail, olderMessages };
};
