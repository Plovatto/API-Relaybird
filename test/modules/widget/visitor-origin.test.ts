import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { visitors } from '../../../src/database/schema/index.js';
import { createPageOriginRecorder } from '../../../src/modules/widget/index.js';
import { sharedDb } from '../../fixtures/app.js';
import { only } from '../../helpers/rows.js';
import { seedVisitorSession } from '../../helpers/widget-public-rows.js';

const NOW = new Date('2026-06-01T10:00:00.000Z');

const record = async (
  pageOrigin: string,
  widget: Parameters<typeof seedVisitorSession>[3] = {},
) => {
  const seeded = await seedVisitorSession(sharedDb(), NOW, {}, widget);
  await createPageOriginRecorder(sharedDb())(
    { visitorId: seeded.row.id, organizationId: seeded.organizationId, locale: 'pt' },
    pageOrigin,
  );
  return only(await sharedDb().select().from(visitors).where(eq(visitors.id, seeded.row.id)));
};

describe('visitor page origin recorder', () => {
  it('RF-WID-12 stores the origin of an allowed host', async () => {
    const stored = await record('https://shop.example', {
      widget: { allowedDomains: ['shop.example'] },
    });

    expect(stored.lastOrigin).toBe('https://shop.example');
  });

  it('RF-WID-12 matches wildcard entries and normalizes the origin', async () => {
    const stored = await record('https://www.shop.example/cart?x=1', {
      widget: { allowedDomains: ['*.shop.example'] },
    });

    expect(stored.lastOrigin).toBe('https://www.shop.example');
  });

  it('RF-WID-12 ignores hosts outside the allowed domains and malformed values', async () => {
    const widget = { widget: { allowedDomains: ['shop.example'] } };

    expect((await record('https://evil.example', widget)).lastOrigin).toBeNull();
    expect((await record('not a url', widget)).lastOrigin).toBeNull();
    expect((await record('javascript:alert(1)', widget)).lastOrigin).toBeNull();
    expect((await record('https://shop.example')).lastOrigin).toBeNull();
  });

  it('RF-WID-12 accepts localhost only in test mode', async () => {
    const closed = await record('http://localhost:3000', {
      widget: { allowedDomains: ['localhost'], testMode: false },
    });
    const open = await record('http://localhost:3000', {
      widget: { allowedDomains: ['localhost'], testMode: true },
    });

    expect(closed.lastOrigin).toBeNull();
    expect(open.lastOrigin).toBe('http://localhost:3000');
  });
});
