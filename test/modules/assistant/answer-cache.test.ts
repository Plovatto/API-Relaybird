import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { organizations } from '../../../src/database/schema/index.js';
import {
  questionHashOf,
  readCachedAnswer,
  storeCachedAnswer,
  type CachedAnswer,
} from '../../../src/modules/assistant/answer-cache.js';
import { buildOrganization } from '../../helpers/identity-rows.js';
import { createTestDb, PGLITE_TIMEOUT_MS } from '../../helpers/test-db.js';

const closers: (() => Promise<void>)[] = [];

const now = new Date('2026-05-10T12:00:00Z');

const answer: CachedAnswer = {
  answer: 'Delivery takes three business days. [1]',
  citations: [
    {
      ordinal: 1,
      chunkId: 'chunk-1',
      documentId: 'document-1',
      title: 'Delivery policy',
      sourceUrl: null,
      snippet: 'Delivery takes three business days.',
      score: 0.91,
    },
  ],
};

const openDb = async () => {
  const testDb = await createTestDb();
  closers.push(testDb.close);
  const [orgA, orgB] = [buildOrganization(), buildOrganization()];
  await testDb.db.insert(organizations).values([orgA, orgB]);
  return { db: testDb.db, orgA, orgB };
};

afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

describe('questionHashOf', () => {
  it('RF-AI-11 is the SHA-256 of the locale, a line break and the normalized question', () => {
    const expected = createHash('sha256').update('pt\nquanto custa o frete').digest('hex');

    expect(questionHashOf('pt', 'Quanto CUSTA o frete?!')).toBe(expected);
  });

  it('RF-AI-11 ignores case, accents, punctuation and spacing', () => {
    expect(questionHashOf('pt', '  Você abre   aos SÁBADOS?  ')).toBe(
      questionHashOf('pt', 'voce abre aos sabados'),
    );
  });

  it('RF-AI-11 differs between locales and between questions', () => {
    expect(questionHashOf('pt', 'hello')).not.toBe(questionHashOf('en', 'hello'));
    expect(questionHashOf('en', 'hello')).not.toBe(questionHashOf('en', 'goodbye'));
  });
});

describe('answer cache', { timeout: PGLITE_TIMEOUT_MS }, () => {
  it('RF-AI-11 stores the validated answer and its citations for 24 hours and reads them back', async () => {
    const { db, orgA } = await openDb();
    const key = { organizationId: orgA.id, questionHash: 'hash-1', kbVersion: 3 };

    await storeCachedAnswer(db, key, answer, now);

    expect(await readCachedAnswer(db, key, now)).toEqual(answer);
    expect(await readCachedAnswer(db, key, new Date('2026-05-11T11:59:59Z'))).toEqual(answer);
    expect(await readCachedAnswer(db, key, new Date('2026-05-11T12:00:00Z'))).toBeUndefined();
  });

  it('RF-AI-11 a different knowledge base version is a miss', async () => {
    const { db, orgA } = await openDb();
    const key = { organizationId: orgA.id, questionHash: 'hash-1', kbVersion: 3 };
    await storeCachedAnswer(db, key, answer, now);

    expect(await readCachedAnswer(db, { ...key, kbVersion: 4 }, now)).toBeUndefined();
  });

  it('RF-AI-11 storing the same key again replaces the answer and renews the expiry', async () => {
    const { db, orgA } = await openDb();
    const key = { organizationId: orgA.id, questionHash: 'hash-1', kbVersion: 1 };
    await storeCachedAnswer(db, key, answer, now);

    const later = new Date('2026-05-11T10:00:00Z');
    await storeCachedAnswer(db, key, { answer: 'New answer [1]', citations: [] }, later);

    expect(await readCachedAnswer(db, key, new Date('2026-05-12T09:00:00Z'))).toEqual({
      answer: 'New answer [1]',
      citations: [],
    });
  });

  it('RN-01 an organization never reads the cached answer of another one', async () => {
    const { db, orgA, orgB } = await openDb();
    await storeCachedAnswer(
      db,
      { organizationId: orgA.id, questionHash: 'hash-1', kbVersion: 1 },
      answer,
      now,
    );

    const lookup = { organizationId: orgB.id, questionHash: 'hash-1', kbVersion: 1 };
    expect(await readCachedAnswer(db, lookup, now)).toBeUndefined();
  });
});
