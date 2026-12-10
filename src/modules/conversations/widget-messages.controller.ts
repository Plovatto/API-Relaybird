import type { RequestHandler } from 'express';
import { getVisitor } from '../widget/visitor-auth.js';
import {
  SendWidgetMessageBodySchema,
  WidgetContactBodySchema,
  WidgetFeedbackBodySchema,
  WidgetHandoffBodySchema,
  type SendWidgetMessageResponse,
} from './widget-messages.model.js';
import type { VisitorActionsService } from './visitor-actions.service.js';
import type { VisitorMessagesService } from './visitor-messages.service.js';

export interface WidgetMessagesControllerDeps {
  service: Pick<VisitorMessagesService, 'submit'>;
  actions: Pick<
    VisitorActionsService,
    'getConversation' | 'rate' | 'requestHandoff' | 'saveContact' | 'close'
  >;
}

export const createWidgetMessagesController = ({
  service,
  actions,
}: WidgetMessagesControllerDeps) => {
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

  const conversation: RequestHandler = async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await actions.getConversation(getVisitor(req)));
  };

  const feedback: RequestHandler = async (req, res) => {
    const body = WidgetFeedbackBodySchema.parse(req.body);
    res.json(await actions.rate(getVisitor(req), body));
  };

  const handoff: RequestHandler = async (req, res) => {
    const body = WidgetHandoffBodySchema.parse(req.body ?? {});
    res.json(await actions.requestHandoff(getVisitor(req), body));
  };

  const contact: RequestHandler = async (req, res) => {
    const body = WidgetContactBodySchema.parse(req.body);
    res.json(await actions.saveContact(getVisitor(req), body));
  };

  const close: RequestHandler = async (req, res) => {
    res.json(await actions.close(getVisitor(req)));
  };

  return { send, conversation, feedback, handoff, contact, close };
};
