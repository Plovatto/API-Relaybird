import { Router } from 'express';
import swaggerUi from 'swagger-ui-express';
import { buildOpenApiDocument } from './openapi.js';
import { socketEventCatalog } from './socket-events.js';

export const createDocsRouter = (): Router => {
  const document = buildOpenApiDocument();
  const router = Router();
  router.get('/docs/openapi.json', (_req, res) => {
    res.json(document);
  });
  router.get('/docs/socket-events.json', (_req, res) => {
    res.json(socketEventCatalog);
  });
  router.get('/docs', (req, res, next) => {
    if (req.path.endsWith('/')) {
      next();
      return;
    }
    res.redirect(301, '/docs/');
  });
  router.use('/docs', swaggerUi.serve, swaggerUi.setup(document));
  return router;
};
