import { Router, type RequestHandler } from 'express';
import { actorKey } from '../../lib/actor-key.js';
import { requirePermission } from '../../middleware/org-access.js';
import type { KeyedEventLimiter } from '../../sockets/event-limiter.js';
import {
  createStaffMessagesController,
  type StaffMessagesControllerDeps,
} from './staff-messages.controller.js';
import { onlyConversationIds } from './only-conversation-ids.js';
import { rateLimited } from './visitor-message-limits.js';

export interface StaffMessagesRouterDeps extends StaffMessagesControllerDeps {
  messageLimiter: KeyedEventLimiter;
}

const limitPerActor =
  (limiter: KeyedEventLimiter): RequestHandler =>
  (req, _res, next) => {
    if (!req.auth) {
      next();
      return;
    }
    const key = actorKey(req.auth);
    if (limiter.allow(key)) next();
    else next(rateLimited(limiter.retryAfterSeconds(key)));
  };

export const createStaffMessagesRouter = ({
  messageLimiter,
  ...deps
}: StaffMessagesRouterDeps): Router => {
  const controller = createStaffMessagesController(deps);
  const router = Router();
  router.post(
    '/api/orgs/:orgId/conversations/:id/messages',
    onlyConversationIds,
    requirePermission('conversations:handle'),
    limitPerActor(messageLimiter),
    controller.send,
  );
  return router;
};
