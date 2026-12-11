import type { RequestHandler } from 'express';
import { idParamOf, organizationOf, uuidParamOf } from '../../middleware/org-request.js';
import { WebhookDeliveriesQuerySchema } from './webhook-deliveries.model.js';
import type { WebhookDeliveriesService } from './webhook-deliveries.service.js';

export interface WebhookDeliveriesControllerDeps {
  service: WebhookDeliveriesService;
}

export const createWebhookDeliveriesController = ({ service }: WebhookDeliveriesControllerDeps) => {
  const list: RequestHandler = async (req, res) => {
    res.json(
      await service.list(
        organizationOf(req).id,
        idParamOf(req),
        WebhookDeliveriesQuerySchema.parse(req.query),
      ),
    );
  };

  const redeliver: RequestHandler = async (req, res) => {
    res
      .status(202)
      .json(
        await service.redeliver(
          organizationOf(req).id,
          idParamOf(req),
          uuidParamOf(req, 'deliveryId'),
        ),
      );
  };

  const sendTest: RequestHandler = async (req, res) => {
    res.status(202).json(await service.sendTest(organizationOf(req).id, idParamOf(req)));
  };

  return { list, redeliver, sendTest };
};
