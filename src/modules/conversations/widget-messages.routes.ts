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
}

export const createWidgetMessagesRouter = ({
  requireVisitor,
  messageLimiter,
  ...deps
}: WidgetMessagesRouterDeps): Router => {
  const controller = createWidgetMessagesController(deps);

  const limitPerVisitor: RequestHandler = (req, _res, next) => {
    const { visitorId } = getVisitor(req);
    if (messageLimiter.allow(visitorId)) {
      next();
      return;
    }
    next(rateLimited(messageLimiter.retryAfterSeconds(visitorId)));
  };

  const router = Router();
  router.get('/api/widget/conversation', requireVisitor, controller.conversation);
  router.post('/api/widget/messages', requireVisitor, limitPerVisitor, controller.send);
  router.post('/api/widget/feedback', requireVisitor, controller.feedback);
  router.post('/api/widget/handoff', requireVisitor, controller.handoff);
  router.post('/api/widget/contact', requireVisitor, controller.contact);
  router.post('/api/widget/close', requireVisitor, controller.close);
  return router;
};
