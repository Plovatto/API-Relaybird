export interface WebhookEnvelope<T = unknown> {
  id: string;
  type: string;
  createdAt: string;
  organizationId: string;
  data: T;
}

export const serializeEnvelope = (envelope: WebhookEnvelope): string =>
  JSON.stringify({
    id: envelope.id,
    type: envelope.type,
    createdAt: envelope.createdAt,
    organizationId: envelope.organizationId,
    data: envelope.data,
  });
