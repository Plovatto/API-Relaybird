import { z } from '../lib/zod.js';
import type { SocketEventContract, SocketEventContracts } from '../sockets/contracts.js';
import { socketEventContracts } from '../sockets/event-contracts.js';

const JsonSchemaObject = z.record(z.string(), z.unknown());

export const SocketEventCatalogSchema = z.object({
  namespaces: z.record(
    z.string(),
    z.object({
      events: z.record(
        z.string(),
        z.object({
          direction: z.enum(['client-to-server', 'server-to-client', 'both']),
          description: z.string(),
          payload: JsonSchemaObject,
          clientPayload: JsonSchemaObject.optional(),
          ack: JsonSchemaObject.optional(),
        }),
      ),
    }),
  ),
});

export type SocketEventCatalog = z.infer<typeof SocketEventCatalogSchema>;

const toEntry = ({ direction, description, payload, clientPayload, ack }: SocketEventContract) => ({
  direction,
  description,
  payload: z.toJSONSchema(payload),
  ...(clientPayload ? { clientPayload: z.toJSONSchema(clientPayload) } : {}),
  ...(ack ? { ack: z.toJSONSchema(ack) } : {}),
});

export const buildSocketEventCatalog = (
  contracts: Readonly<Record<string, SocketEventContracts>>,
): SocketEventCatalog => ({
  namespaces: Object.fromEntries(
    Object.entries(contracts).map(([namespace, events]) => [
      namespace,
      {
        events: Object.fromEntries(
          Object.entries(events).map(([event, contract]) => [event, toEntry(contract)]),
        ),
      },
    ]),
  ),
});

export const socketEventCatalog: SocketEventCatalog = buildSocketEventCatalog(socketEventContracts);
