import { v7 as uuidv7 } from 'uuid';
import { describe, expect, it } from 'vitest';
import { VISITOR_IP_ORGANIZATION_RATE_LIMIT } from '../../../src/config/widget.js';
import { createVisitorMessageLimits } from '../../../src/modules/conversations/visitor-message-limits.js';
import { sharedDb } from '../../fixtures/app.js';

const HOUR_MS = 3_600_000;

describe('visitor message limits', () => {
  it('SEG-11 allows 60 messages per hour per IP and organization, then answers RATE_LIMITED', async () => {
    let now = new Date('2026-06-01T10:00:00.000Z');
    const limits = createVisitorMessageLimits({ db: sharedDb(), clock: () => now });
    const organizationId = uuidv7();
    const sender = { organizationId, address: '203.0.113.5' };

    for (let index = 0; index < VISITOR_IP_ORGANIZATION_RATE_LIMIT.limit; index += 1) {
      await limits.assertAllowed({ ...sender, visitorId: uuidv7() });
    }
    const rejected = await limits
      .assertAllowed({ ...sender, visitorId: uuidv7() })
      .then(() => null)
      .catch((error: unknown) => error);

    expect(rejected).toMatchObject({
      status: 429,
      code: 'RATE_LIMITED',
      details: { retryAfterSeconds: 3600 },
    });
    await expect(
      limits.assertAllowed({
        organizationId: uuidv7(),
        address: sender.address,
        visitorId: uuidv7(),
      }),
    ).resolves.toBeUndefined();
    await expect(
      limits.assertAllowed({ ...sender, address: '203.0.113.6', visitorId: uuidv7() }),
    ).resolves.toBeUndefined();

    now = new Date(now.getTime() + HOUR_MS);

    await expect(limits.assertAllowed({ ...sender, visitorId: uuidv7() })).resolves.toBeUndefined();
  });

  it('SEG-11 groups IPv6 addresses of the same subnet and still limits a missing address', async () => {
    const limits = createVisitorMessageLimits({
      db: sharedDb(),
      clock: () => new Date('2026-06-01T10:00:00.000Z'),
    });
    const organizationId = uuidv7();

    for (let index = 0; index < 30; index += 1) {
      await limits.assertAllowed({
        organizationId,
        address: `2001:db8:1:1::${index.toString(16)}`,
        visitorId: uuidv7(),
      });
      await limits.assertAllowed({
        organizationId,
        address: `2001:db8:1:1:ffff::${index.toString(16)}`,
        visitorId: uuidv7(),
      });
    }

    await expect(
      limits.assertAllowed({ organizationId, address: '2001:db8:1:1::ff', visitorId: uuidv7() }),
    ).rejects.toMatchObject({ code: 'RATE_LIMITED' });

    const unknownOrganization = uuidv7();
    for (let index = 0; index < VISITOR_IP_ORGANIZATION_RATE_LIMIT.limit; index += 1) {
      await limits.assertAllowed({
        organizationId: unknownOrganization,
        address: undefined,
        visitorId: uuidv7(),
      });
    }
    await expect(
      limits.assertAllowed({
        organizationId: unknownOrganization,
        address: undefined,
        visitorId: uuidv7(),
      }),
    ).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  });
});
