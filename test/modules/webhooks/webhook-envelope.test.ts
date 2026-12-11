import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { WEBHOOK_EVENT_TYPES, WEBHOOK_TEST_EVENT_TYPE } from '../../../src/config/webhooks.js';
import { serializeEnvelope } from '../../../src/modules/webhooks/webhook-envelope.js';

const envelopeArbitrary = fc.record({
  data: fc.dictionary(fc.string(), fc.jsonValue()),
  organizationId: fc.uuid(),
  createdAt: fc.date({ noInvalidDate: true }).map((date) => date.toISOString()),
  type: fc.constantFrom(...WEBHOOK_EVENT_TYPES, WEBHOOK_TEST_EVENT_TYPE),
  id: fc.uuid().map((uuid) => `evt_${uuid.replaceAll('-', '')}`),
});

describe('webhook envelope', () => {
  it('RF-HOOK-02 the envelope keys are in the order id, type, createdAt, organizationId, data', () => {
    fc.assert(
      fc.property(envelopeArbitrary, (envelope) => {
        const keys = Object.keys(JSON.parse(serializeEnvelope(envelope)) as object);
        expect(keys).toEqual(['id', 'type', 'createdAt', 'organizationId', 'data']);
      }),
    );
  });

  it('RF-HOOK-02 the body has no spacing', () => {
    const body = serializeEnvelope({
      id: 'evt_1',
      type: 'webhook.test',
      createdAt: '2026-12-11T10:00:00.000Z',
      organizationId: 'org',
      data: { endpointId: 'e', message: 'hi there' },
    });
    expect(body).toBe(
      '{"id":"evt_1","type":"webhook.test","createdAt":"2026-12-11T10:00:00.000Z","organizationId":"org","data":{"endpointId":"e","message":"hi there"}}',
    );
  });

  it('RF-HOOK-02 parsing then serializing an envelope reproduces the body', () => {
    fc.assert(
      fc.property(envelopeArbitrary, (envelope) => {
        const body = serializeEnvelope(envelope);
        expect(serializeEnvelope(JSON.parse(body) as typeof envelope)).toBe(body);
      }),
    );
  });
});
