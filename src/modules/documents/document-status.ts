import { DOCUMENT_STATUS_EVENT, type DocumentStatusPayload } from '../../sockets/contracts.js';
import type { RealtimeHub } from '../../sockets/index.js';

export const publishDocumentStatus = (
  realtime: RealtimeHub,
  organizationId: string,
  payload: DocumentStatusPayload,
): void => {
  realtime.publishToOrganization(organizationId, DOCUMENT_STATUS_EVENT, payload);
};
