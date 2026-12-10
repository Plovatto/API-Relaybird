import type { RequestHandler } from 'express';
import { CreateVisitorSessionBodySchema, WidgetConfigParamsSchema } from './widget-public.model.js';
import type { WidgetPublicService } from './widget-public.service.js';

export interface WidgetPublicControllerDeps {
  service: WidgetPublicService;
}

export const createWidgetPublicController = ({ service }: WidgetPublicControllerDeps) => {
  const config: RequestHandler = async (req, res) => {
    const { publicKey } = WidgetConfigParamsSchema.parse(req.params);
    res.json(await service.getConfig(publicKey));
  };

  const createSession: RequestHandler = async (req, res) => {
    const body = CreateVisitorSessionBodySchema.parse(req.body);
    res.status(201).json(await service.createSession(body));
  };

  return { config, createSession };
};
