import { z } from '../lib/zod.js';
import { socketEventContracts, type SocketEventContract } from '../sockets/contracts.js';

const JsonSchemaObject = z.record(z.string(), z.unknown());

export const SocketEventCatalogSchema = z.object({
  namespaces: z.record(
    z.string(),
    z.object({
      events: z.record(
        z.string(),
        z.object({
          direction: z.enum(['client-to-server', 'server-to-client']),
          description: z.string(),
          payload: JsonSchemaObject,
          ack: JsonSchemaObject.optional(),
        }),
      ),
    }),
  ),
});

export type SocketEventCatalog = z.infer<typeof SocketEventCatalogSchema>;

const toEntry = ({ direction, description, payload, ack }: SocketEventContract) => ({
  direction,
  description,
  payload: z.toJSONSchema(payload),
  ...(ack ? { ack: z.toJSONSchema(ack) } : {}),
});

export const buildSocketEventCatalog = (
  contracts: Readonly<Record<string, SocketEventContract>>,
): SocketEventCatalog => {
  const catalog: SocketEventCatalog = { namespaces: {} };
  for (const [event, contract] of Object.entries(contracts)) {
    const namespace = (catalog.namespaces[contract.namespace] ??= { events: {} });
    namespace.events[event] = toEntry(contract);
  }
  return catalog;
};

export const socketEventCatalog: SocketEventCatalog = buildSocketEventCatalog(socketEventContracts);
