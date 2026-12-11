import type { RequestHandler } from 'express';
import { AppError } from '../../lib/app-error.js';
import { messages } from '../../lib/messages.js';
import { AnalyticsQuerySchema } from './analytics.model.js';
import type { AnalyticsService } from './analytics.service.js';

export interface AnalyticsControllerDeps {
  service: Pick<AnalyticsService, 'read'>;
}

export const createAnalyticsController = ({ service }: AnalyticsControllerDeps) => {
  const read: RequestHandler = async (req, res) => {
    if (!req.membership) throw new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);
    const query = AnalyticsQuerySchema.parse(req.query);
    const { id, timezone } = req.membership.organization;
    res.json(await service.read({ organizationId: id, timezone }, query));
  };

  return { read };
};
