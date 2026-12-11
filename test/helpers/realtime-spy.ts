import { DOCUMENT_STATUS_EVENT, DocumentStatusPayloadSchema } from '../../src/sockets/contracts.js';
import { noopRealtimeHub, type RealtimeHub } from '../../src/sockets/index.js';

export interface PublishedEvent {
  organizationId: string;
  event: string;
  payload: unknown;
}

interface PublishedVisitorEvent {
  visitorId: string;
  event: string;
  payload: unknown;
}

interface PublishedConversationEvent {
  conversationId: string;
  event: string;
  payload: unknown;
}

export const createRealtimeSpy = () => {
  const events: PublishedEvent[] = [];
  const conversationEvents: PublishedConversationEvent[] = [];
  const visitorEvents: PublishedVisitorEvent[] = [];
  const visitorDisconnections: string[] = [];
  const sessionDisconnections: string[] = [];
  let onlineMembers = 0;
  const realtime: RealtimeHub = {
    ...noopRealtimeHub,
    disconnectSessions: (sessionIds) => {
      sessionDisconnections.push(...sessionIds);
    },
    publishToOrganization: (organizationId, event, payload) => {
      events.push({ organizationId, event, payload });
    },
    publishToConversation: (conversationId, event, payload) => {
      conversationEvents.push({ conversationId, event, payload });
    },
    publishToVisitor: (visitorId, event, payload) => {
      visitorEvents.push({ visitorId, event, payload });
    },
    countOnlineMembers: () => onlineMembers,
    disconnectVisitors: (organizationId) => {
      visitorDisconnections.push(organizationId);
    },
  };
  const publishedTo = (organizationId: string): PublishedEvent[] =>
    events.filter((entry) => entry.organizationId === organizationId);
  const visitorEventsOf = (visitorId: string, event?: string): unknown[] =>
    visitorEvents
      .filter(
        (entry) => entry.visitorId === visitorId && (event === undefined || entry.event === event),
      )
      .map((entry) => entry.payload);
  const setOnlineMembers = (count: number): void => {
    onlineMembers = count;
  };
  const conversationEventsOf = (conversationId: string, event: string): unknown[] =>
    conversationEvents
      .filter((entry) => entry.conversationId === conversationId && entry.event === event)
      .map((entry) => entry.payload);
  return {
    events,
    conversationEventsOf,
    visitorEvents,
    visitorDisconnections,
    sessionDisconnections,
    realtime,
    publishedTo,
    visitorEventsOf,
    setOnlineMembers,
  };
};

export const statusesOf = (events: readonly PublishedEvent[]) =>
  events.map((entry) => DocumentStatusPayloadSchema.parse(entry.payload));

export const queuedEvent = (organizationId: string, documentId: string): PublishedEvent => ({
  organizationId,
  event: DOCUMENT_STATUS_EVENT,
  payload: { documentId, status: 'queued', progress: 0, errorCode: null },
});
