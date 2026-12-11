import type { RequestHandler } from 'express';
import { AppError } from '../../lib/app-error.js';
import { messages } from '../../lib/messages.js';
import type { BillingService } from './billing.service.js';

export interface BillingControllerDeps {
  service: BillingService;
}

export const createBillingController = ({ service }: BillingControllerDeps) => {
  const overview: RequestHandler = async (req, res) => {
    if (!req.membership) throw new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);
    res.json(await service.overview(req.membership.organization));
  };

  return { overview };
};
