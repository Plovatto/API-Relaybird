import { v7 as uuidv7 } from 'uuid';
import { describe, expect, it } from 'vitest';
import { createLogger } from '../../../src/config/logger.js';
import { documents, organizations } from '../../../src/database/schema/index.js';
import { createWebhookEventsPort } from '../../../src/modules/webhooks/index.js';
import { documentKey, MemoryStorage } from '../../../src/storage/index.js';
import { sharedDb } from '../../fixtures/app.js';
import { buildOrganization } from '../../helpers/identity-rows.js';
import { ingestContext, setupIngestion } from '../../helpers/ingestion-setup.js';
import { buildDocument } from '../../helpers/knowledge-rows.js';
import { deliveredEvents, subscribeToAllEvents } from '../../helpers/webhook-event-rows.js';

const NOON = new Date('2030-06-01T12:00:00Z');

const PARAGRAPH = 'Delivery takes three business days across the whole country.';

const ingestText = async (text: string) => {
  const organization = buildOrganization();
  await sharedDb().insert(organizations).values(organization);
  await subscribeToAllEvents(organization.id);
  const bytes = Buffer.from(text, 'utf8');
  const id = uuidv7();
  const document = buildDocument(organization.id, {
    id,
    revision: 1,
    storageKey: documentKey(organization.id, id),
    title: 'Delivery policy',
    sourceType: 'txt',
    sizeBytes: bytes.length,
  });
  await sharedDb().insert(documents).values(document);
  const storage = new MemoryStorage();
  await storage.put(documentKey(organization.id, document.id), bytes);
  const { handler } = setupIngestion(
    {
      webhooks: createWebhookEventsPort({
        db: sharedDb(),
        clock: () => NOON,
        logger: createLogger({ level: 'silent' }),
      }),
    },
    storage,
  );
  await handler(ingestContext(document.id));
  return { organizationId: organization.id, documentId: document.id };
};

describe('document webhook events', () => {
  it('a ready document sends document.ready with title, type and chunk count', async () => {
    const { organizationId, documentId } = await ingestText(PARAGRAPH);

    expect(await deliveredEvents(organizationId)).toMatchObject([
      {
        type: 'document.ready',
        organizationId,
        payload: { documentId, title: 'Delivery policy', sourceType: 'txt', chunkCount: 1 },
      },
    ]);
  });

  it('a failed document sends document.failed with title, type and error code', async () => {
    const { organizationId, documentId } = await ingestText('ok');

    expect(await deliveredEvents(organizationId)).toMatchObject([
      {
        type: 'document.failed',
        organizationId,
        payload: {
          documentId,
          title: 'Delivery policy',
          sourceType: 'txt',
          errorCode: 'DOCUMENT_NO_TEXT',
        },
      },
    ]);
  });
});
