import { DOCUMENT_STATUS_EVENT, DocumentStatusPayloadSchema } from '../../src/sockets/contracts.js';
import { noopRealtimeHub, type RealtimeHub } from '../../src/sockets/index.js';

export interface PublishedEvent {
  organizationId: string;
  event: string;
  payload: unknown;
}

export const createRealtimeSpy = () => {
  const events: PublishedEvent[] = [];
  const visitorDisconnections: string[] = [];
  const realtime: RealtimeHub = {
    ...noopRealtimeHub,
    publishToOrganization: (organizationId, event, payload) => {
      events.push({ organizationId, event, payload });
    },
    disconnectVisitors: (organizationId) => {
      visitorDisconnections.push(organizationId);
    },
  };
  const publishedTo = (organizationId: string): PublishedEvent[] =>
    events.filter((entry) => entry.organizationId === organizationId);
  return { events, visitorDisconnections, realtime, publishedTo };
};

export const statusesOf = (events: readonly PublishedEvent[]) =>
  events.map((entry) => DocumentStatusPayloadSchema.parse(entry.payload));

export const queuedEvent = (organizationId: string, documentId: string): PublishedEvent => ({
  organizationId,
  event: DOCUMENT_STATUS_EVENT,
  payload: { documentId, status: 'queued', progress: 0, errorCode: null },
});
