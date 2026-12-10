import { Router, type RequestHandler } from 'express';
import type { KeyedEventLimiter } from '../../sockets/event-limiter.js';
import { getVisitor } from '../widget/visitor-auth.js';
import {
  createWidgetMessagesController,
  type WidgetMessagesControllerDeps,
} from './widget-messages.controller.js';
import { rateLimited } from './visitor-message-limits.js';

export interface WidgetMessagesRouterDeps extends WidgetMessagesControllerDeps {
  requireVisitor: RequestHandler;
  messageLimiter: KeyedEventLimiter;
  actionLimiter: KeyedEventLimiter;
}

const limitPerVisitor =
  (limiter: KeyedEventLimiter): RequestHandler =>
  (req, _res, next) => {
    const { visitorId } = getVisitor(req);
    if (limiter.allow(visitorId)) {
      next();
      return;
    }
    next(rateLimited(limiter.retryAfterSeconds(visitorId)));
  };

export const createWidgetMessagesRouter = ({
  requireVisitor,
  messageLimiter,
  actionLimiter,
  ...deps
}: WidgetMessagesRouterDeps): Router => {
  const controller = createWidgetMessagesController(deps);
  const limitMessages = limitPerVisitor(messageLimiter);
  const limitActions = limitPerVisitor(actionLimiter);

  const router = Router();
  router.get('/api/widget/conversation', requireVisitor, controller.conversation);
  router.post('/api/widget/messages', requireVisitor, limitMessages, controller.send);
  router.post('/api/widget/feedback', requireVisitor, limitActions, controller.feedback);
  router.post('/api/widget/handoff', requireVisitor, limitActions, controller.handoff);
  router.post('/api/widget/contact', requireVisitor, limitActions, controller.contact);
  router.post('/api/widget/close', requireVisitor, limitActions, controller.close);
  return router;
};
