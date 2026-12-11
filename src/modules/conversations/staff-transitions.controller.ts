import type { Request, RequestHandler } from 'express';
import { AppError } from '../../lib/app-error.js';
import { messages } from '../../lib/messages.js';
import { idParamOf, organizationOf } from '../../middleware/org-request.js';
import type { StaffActor, StaffTransitionsService } from './staff-transitions.service.js';

export interface StaffTransitionsControllerDeps {
  service: StaffTransitionsService;
}

const actorOf = (req: Request): StaffActor => {
  if (!req.membership || !req.auth) throw new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);
  return {
    membershipId: req.membership.membershipId,
    role: req.membership.role,
    userId: req.auth.userId,
  };
};

export const createStaffTransitionsController = ({ service }: StaffTransitionsControllerDeps) => {
  const handler =
    (run: StaffTransitionsService[keyof StaffTransitionsService]): RequestHandler =>
    async (req, res) => {
      res.json(await run(organizationOf(req).id, idParamOf(req), actorOf(req)));
    };

  return {
    claim: handler(service.claim),
    release: handler(service.release),
    returnToAi: handler(service.returnToAi),
    close: handler(service.close),
  };
};
