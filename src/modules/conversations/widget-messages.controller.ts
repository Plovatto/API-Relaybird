import type { RequestHandler } from 'express';
import { getVisitor } from '../widget/visitor-auth.js';
import {
  SendWidgetMessageBodySchema,
  type SendWidgetMessageResponse,
} from './widget-messages.model.js';
import type { VisitorMessagesService } from './visitor-messages.service.js';

export interface WidgetMessagesControllerDeps {
  service: Pick<VisitorMessagesService, 'submit'>;
}

export const createWidgetMessagesController = ({ service }: WidgetMessagesControllerDeps) => {
  const send: RequestHandler = async (req, res) => {
    const body = SendWidgetMessageBodySchema.parse(req.body);
    const { message, reply } = await service.submit({
      visitor: getVisitor(req),
      address: req.ip,
      ...body,
    });
    const { answer, status } = await reply;
    const response: SendWidgetMessageResponse = { message, answer, status };
    res.json(response);
  };

  return { send };
};
