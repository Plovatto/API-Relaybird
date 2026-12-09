import { afterEach, describe, expect, it } from 'vitest';
import { organizations, usageCounters } from '../src/database/schema/index.js';
import { getUsage, reserveAiMessage } from '../src/modules/assistant/quota.js';
import { buildUsageCounter } from '../test/helpers/assistant-rows.js';
import { buildOrganization } from '../test/helpers/identity-rows.js';
import { createPgTestDb } from './helpers/pg-test-db.js';

const closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

describe('monthly AI quota on Postgres', () => {
  it('RF-AI-14 parallel reservations from separate connections never pass the limit', async () => {
    const testDb = await createPgTestDb();
    closers.push(testDb.close);
    const organization = buildOrganization();
    await testDb.db.insert(organizations).values(organization);
    await testDb.db
      .insert(usageCounters)
      .values(buildUsageCounter(organization.id, { period: '2026-05', aiMessages: 95 }));
    const now = new Date('2026-05-10T12:00:00Z');
    const connections = Array.from({ length: 12 }, () => testDb.connect());

    const results = await Promise.all(
      connections.map((connection) => reserveAiMessage(connection, organization.id, now)),
    );

    expect(results.filter(Boolean)).toHaveLength(5);
    expect(await getUsage(testDb.db, organization.id, now)).toEqual({ used: 100, limit: 100 });
  });
});
