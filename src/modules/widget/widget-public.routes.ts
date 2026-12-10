import { Router, type RequestHandler } from 'express';
import { publicCorsPolicy } from '../../middleware/cors.js';
import {
  createWidgetPublicController,
  type WidgetPublicControllerDeps,
} from './widget-public.controller.js';

export interface WidgetPublicRoutersDeps extends WidgetPublicControllerDeps {
  configRateLimit: RequestHandler;
  sessionRateLimit: RequestHandler;
}

const noStore: RequestHandler = (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
};

export const createWidgetPublicRouters = ({
  configRateLimit,
  sessionRateLimit,
  ...deps
}: WidgetPublicRoutersDeps): { configRouter: Router; sessionsRouter: Router } => {
  const controller = createWidgetPublicController(deps);
  const cors = publicCorsPolicy();

  const configRouter = Router();
  configRouter.get(
    '/api/widget/:publicKey/config',
    cors,
    noStore,
    configRateLimit,
    controller.config,
  );
  configRouter.options('/api/widget/:publicKey/config', cors);

  const sessionsRouter = Router();
  sessionsRouter.post('/api/widget/sessions', noStore, sessionRateLimit, controller.createSession);

  return { configRouter, sessionsRouter };
};
