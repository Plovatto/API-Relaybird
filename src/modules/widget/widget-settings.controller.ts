import type { Request, RequestHandler } from 'express';
import { AppError } from '../../lib/app-error.js';
import { messages } from '../../lib/messages.js';
import { WidgetSettingsBodySchema } from './widget-settings.model.js';
import type { WidgetSettingsActor, WidgetSettingsService } from './widget-settings.service.js';

export interface WidgetSettingsControllerDeps {
  service: WidgetSettingsService;
}

const notFound = () => new AppError(404, 'NOT_FOUND', messages.NOT_FOUND);

const actorOf = (req: Request): WidgetSettingsActor => {
  if (!req.auth || !req.membership) throw notFound();
  const { organization } = req.membership;
  return {
    userId: req.auth.userId,
    organizationId: organization.id,
    plan: organization.plan,
    ip: req.ip,
  };
};

export const createWidgetSettingsController = ({ service }: WidgetSettingsControllerDeps) => {
  const get: RequestHandler = async (req, res) => {
    res.json(await service.get(actorOf(req).organizationId));
  };

  const update: RequestHandler = async (req, res) => {
    res.json(await service.update(actorOf(req), WidgetSettingsBodySchema.parse(req.body)));
  };

  const rotateKey: RequestHandler = async (req, res) => {
    res.json(await service.rotateKey(actorOf(req)));
  };

  return { get, update, rotateKey };
};
