import { z } from '../lib/zod.js';

export const SocketEventCatalogSchema = z.object({
  namespaces: z.record(
    z.string(),
    z.object({
      events: z.record(
        z.string(),
        z.object({
          direction: z.enum(['client-to-server', 'server-to-client']),
          description: z.string(),
          payload: z.record(z.string(), z.unknown()),
        }),
      ),
    }),
  ),
});

export type SocketEventCatalog = z.infer<typeof SocketEventCatalogSchema>;

export const socketEventCatalog: SocketEventCatalog = { namespaces: {} };
