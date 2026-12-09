import { describe, expect, it, vi } from 'vitest';
import { LlmCallBudgetError } from '../../src/llm/errors.js';
import { FAKE_NO_ANSWER, FakeLlmProvider } from '../../src/llm/fake-provider.js';
import { EMBEDDING_DIMENSIONS, type LlmMessage, type LlmProvider } from '../../src/llm/types.js';

const messages: LlmMessage[] = [{ role: 'user', content: 'hello' }];

const collect = async (stream: AsyncIterable<string>): Promise<string[]> => {
  const chunks: string[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  return chunks;
};

const cosine = (left: number[] | undefined, right: number[] | undefined): number =>
  (left ?? []).reduce((sum, value, index) => sum + value * (right?.[index] ?? 0), 0);

const answerMessages = (sources: string[], question: string): LlmMessage[] => [
  { role: 'system', content: 'Answer only from the sources.' },
  {
    role: 'user',
    content: `<sources>\n${sources.join('\n')}\n</sources>\n<question>${question}</question>`,
  },
];

describe('FakeLlmProvider', () => {
  it('RF-AI-13 same text gives the same 768-d vector', async () => {
    const provider = new FakeLlmProvider();

    const [first] = await provider.embed(['invoice policy']);
    const [second] = await new FakeLlmProvider().embed(['invoice policy']);

    expect(first).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(EMBEDDING_DIMENSIONS).toBe(768);
    expect(second).toEqual(first);
  });

  it('RF-AI-13 different texts give different vectors', async () => {
    const [first, second] = await new FakeLlmProvider().embed(['alpha', 'beta']);

    expect(first).not.toEqual(second);
  });

  it('RF-AI-13 vectors are unit length', async () => {
    const vectors = await new FakeLlmProvider().embed(['alpha', '', 'a much longer sentence']);

    for (const vector of vectors) {
      const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
      expect(norm).toBeCloseTo(1, 10);
    }
  });

  it('RF-AI-13 scripted answers come in order then the derived answer', async () => {
    const provider: LlmProvider = new FakeLlmProvider(['first', 'second']);

    expect(await provider.complete(messages)).toBe('first');
    expect(await provider.complete(messages)).toBe('second');
    expect(await provider.complete(messages)).toBe('hello');
    expect(await provider.complete(messages)).toBe('hello');
  });

  it('RF-AI-13 scripted stream yields chunks in order', async () => {
    const provider: LlmProvider = new FakeLlmProvider(['  Hello brave  new world\n']);

    const chunks = await collect(provider.stream(messages));

    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.join('')).toBe('  Hello brave  new world\n');
    expect(chunks.map((chunk) => chunk.trim()).filter(Boolean)).toEqual([
      'Hello',
      'brave',
      'new',
      'world',
    ]);
  });

  it('RF-AI-13 stream shares the answer queue with complete', async () => {
    const provider: LlmProvider = new FakeLlmProvider(['one', 'two words']);

    expect(await provider.complete(messages)).toBe('one');
    expect((await collect(provider.stream(messages))).join('')).toBe('two words');
    expect((await collect(provider.stream(messages))).join('')).toBe('hello');
  });

  it('RF-AI-13 stream of an empty answer yields no chunks', async () => {
    const provider: LlmProvider = new FakeLlmProvider(['']);

    expect(await collect(provider.stream(messages))).toEqual([]);
  });

  it('RF-AI-13 texts sharing words are more similar than unrelated texts', async () => {
    const [query, related, unrelated] = await new FakeLlmProvider().embed([
      'refund policy for damaged items',
      'Our refund policy covers damaged items within 30 days.',
      'opening hours on public holidays',
    ]);

    expect(cosine(query, related)).toBeGreaterThan(0.4);
    expect(cosine(query, unrelated)).toBeLessThan(0.3);
  });

  it('RF-AI-13 embeddings ignore case and punctuation', async () => {
    const [plain, shouted] = await new FakeLlmProvider().embed([
      'refund policy',
      'REFUND, Policy!',
    ]);

    expect(shouted).toEqual(plain);
  });

  it('RF-AI-13 empty or symbol-only text gives one fixed unit vector', async () => {
    const [empty, symbols, other] = await new FakeLlmProvider().embed(['', '?!...', '  ']);

    expect(empty).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(empty?.[0]).toBe(1);
    expect(symbols).toEqual(empty);
    expect(other).toEqual(empty);
  });

  it('RF-AI-13 a request without a sources block is a rewrite and echoes the last user message', async () => {
    const provider: LlmProvider = new FakeLlmProvider();

    const rewritten = await provider.complete([
      { role: 'system', content: 'Rewrite the question.' },
      { role: 'user', content: 'first message' },
      { role: 'assistant', content: 'reply' },
      { role: 'user', content: 'what about shipping?' },
    ]);

    expect(rewritten).toBe('what about shipping?');
  });

  it('RF-AI-13 a rewrite request echoes only the content of the question tags', async () => {
    const provider: LlmProvider = new FakeLlmProvider();

    const rewritten = await provider.complete([
      { role: 'system', content: 'Rewrite the question.' },
      {
        role: 'user',
        content: 'Conversation:\nuser: hello\n\n<question>what about shipping?</question>',
      },
    ]);

    expect(rewritten).toBe('what about shipping?');
  });

  it('RF-AI-13 an answer request replies with the first sentence of source 1 and its citation', async () => {
    const provider: LlmProvider = new FakeLlmProvider();

    const answer = await provider.complete(
      answerMessages(
        [
          '<source id="1" title="Refunds">Refunds take five days. Contact support first.</source>',
          '<source id="2" title="Shipping">Shipping is free.</source>',
        ],
        'how long do refunds take?',
      ),
    );

    expect(answer).toBe('Refunds take five days. [1]');
  });

  it('RF-AI-13 an answer request keeps the whole source when it has no sentence end', async () => {
    const provider: LlmProvider = new FakeLlmProvider();

    const answer = await provider.complete(
      answerMessages(['<source id="1" title="Hours">Open every day from nine</source>'], 'hours?'),
    );

    expect(answer).toBe('Open every day from nine [1]');
  });

  it('RF-AI-13 an answer request with an empty sources block replies NO_ANSWER', async () => {
    const provider: LlmProvider = new FakeLlmProvider();

    expect(await provider.complete(answerMessages([], 'anything?'))).toBe(FAKE_NO_ANSWER);
    expect(FAKE_NO_ANSWER).toBe('NO_ANSWER');
  });

  it('RF-AI-13 scripted answers win over derived answers', async () => {
    const provider: LlmProvider = new FakeLlmProvider(['scripted']);

    const first = await provider.complete(
      answerMessages(['<source id="1" title="A">Alpha beta.</source>'], 'q'),
    );
    const second = await provider.complete(
      answerMessages(['<source id="1" title="A">Alpha beta.</source>'], 'q'),
    );

    expect(first).toBe('scripted');
    expect(second).toBe('Alpha beta. [1]');
  });

  it('RF-AI-13 the stream of a derived answer splits it into chunks', async () => {
    const provider: LlmProvider = new FakeLlmProvider();

    const chunks = await collect(
      provider.stream(answerMessages(['<source id="1" title="A">Alpha beta gamma.</source>'], 'q')),
    );

    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.join('')).toBe('Alpha beta gamma. [1]');
  });

  it('SEG-11 a model request reserves its attempt first and stops when the budget is gone', async () => {
    const provider: LlmProvider = new FakeLlmProvider(['scripted']);
    const reserveAttempt = vi
      .fn<() => Promise<boolean>>()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    const options = { maxOutputTokens: 10, temperature: 0, reserveAttempt };

    expect(await provider.complete(messages, options)).toBe('scripted');
    await expect(provider.complete(messages, options)).rejects.toBeInstanceOf(LlmCallBudgetError);
    expect(reserveAttempt).toHaveBeenCalledTimes(2);
  });
});
