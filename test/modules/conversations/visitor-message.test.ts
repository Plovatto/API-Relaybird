import { v7 as uuidv7 } from 'uuid';
import { describe, expect, it } from 'vitest';
import {
  agentFirstName,
  toVisitorMessage,
  type VisitorMessageRow,
} from '../../../src/modules/conversations/index.js';
import { VisitorMessageSchema } from '../../../src/sockets/visitor-contracts.js';

const row = (overrides: Partial<VisitorMessageRow> = {}): VisitorMessageRow => ({
  id: uuidv7(),
  conversationId: uuidv7(),
  authorType: 'agent',
  isInternalNote: false,
  content: 'Your order ships today.',
  status: 'final',
  createdAt: new Date('2026-06-01T10:00:00.000Z'),
  agentDisplayName: 'Ana Souza',
  citations: [],
  offerHandoff: false,
  canRate: false,
  feedback: null,
  ...overrides,
});

describe('visitor message mapper', () => {
  it('RN-17 an internal note is never mapped to a visitor payload', () => {
    expect(toVisitorMessage(row({ isInternalNote: true }))).toBeNull();
    expect(toVisitorMessage(row({ isInternalNote: true, authorType: 'ai' }))).toBeNull();
  });

  it('RF-HUM-03 an agent author keeps only the first word of the display name', () => {
    const message = toVisitorMessage(row());

    expect(message).toMatchObject({ authorName: 'Ana', createdAt: '2026-06-01T10:00:00.000Z' });
    expect(VisitorMessageSchema.safeParse(message).success).toBe(true);
  });

  it('RN-17 a display name that is not a plain first name is never exposed', () => {
    for (const displayName of ['ana@example.com', 'ana@example.com Souza', 'Dr. Ana', '', null]) {
      expect(agentFirstName(displayName)).toBeNull();
    }
    expect(agentFirstName("  Jean-Luc O'Neil")).toBe('Jean-Luc');
    expect(agentFirstName('Élodie')).toBe('Élodie');
  });

  it('RN-17 only agent messages carry an author name', () => {
    expect(toVisitorMessage(row({ authorType: 'ai' }))).toMatchObject({ authorName: null });
    expect(toVisitorMessage(row({ authorType: 'visitor' }))).toMatchObject({ authorName: null });
  });

  it('RN-17 citations keep only ordinal, title, snippet and source URL', () => {
    const leaking = {
      ordinal: 1,
      documentTitle: 'Delivery policy',
      snippet: 'Three days',
      sourceUrl: null,
      documentId: uuidv7(),
      chunkId: uuidv7(),
      score: 0.92,
    };

    const message = toVisitorMessage(row({ authorType: 'ai', citations: [leaking] }));

    expect(message?.citations).toEqual([
      { ordinal: 1, documentTitle: 'Delivery policy', snippet: 'Three days', sourceUrl: null },
    ]);
    expect(VisitorMessageSchema.safeParse(message).success).toBe(true);
  });

  it('SEG-06 a citation exposes its source URL only when it uses https', () => {
    const cited = (ordinal: number, sourceUrl: string | null) => ({
      ordinal,
      documentTitle: 'Delivery policy',
      snippet: 'Three days',
      sourceUrl,
    });

    const message = toVisitorMessage(
      row({
        authorType: 'ai',
        citations: [
          cited(1, 'https://shop.example/delivery'),
          cited(2, 'http://shop.example/delivery'),
          cited(3, 'javascript:alert(1)'),
          cited(4, 'not a url'),
          cited(5, null),
        ],
      }),
    );

    expect(message?.citations.map(({ sourceUrl }) => sourceUrl)).toEqual([
      'https://shop.example/delivery',
      null,
      null,
      null,
      null,
    ]);
  });
});
