import { OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import { createRegistry } from './registry.js';

export const API_VERSION = '0.0.0';

export const buildOpenApiDocument = () =>
  new OpenApiGeneratorV31(createRegistry().definitions).generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'Relaybird API',
      version: API_VERSION,
      description: 'REST contract of the Relaybird API, generated from its Zod schemas.',
    },
  });
