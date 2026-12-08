import { describe, expect, it } from 'vitest';
import { FAKE_DEFAULT_ANSWER, FakeLlmProvider } from '../../src/llm/fake-provider.js';
import { EMBEDDING_DIMENSIONS, type LlmMessage, type LlmProvider } from '../../src/llm/types.js';

const messages: LlmMessage[] = [{ role: 'user', content: 'hello' }];

const collect = async (stream: AsyncIterable<string>): Promise<string[]> => {
  const chunks: string[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  return chunks;
};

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

  it('RF-AI-13 scripted answers come in order then the default', async () => {
    const provider: LlmProvider = new FakeLlmProvider(['first', 'second']);

    expect(await provider.complete(messages)).toBe('first');
    expect(await provider.complete(messages)).toBe('second');
    expect(await provider.complete(messages)).toBe(FAKE_DEFAULT_ANSWER);
    expect(await provider.complete(messages)).toBe(FAKE_DEFAULT_ANSWER);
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
    expect((await collect(provider.stream(messages))).join('')).toBe(FAKE_DEFAULT_ANSWER);
  });

  it('RF-AI-13 stream of an empty answer yields no chunks', async () => {
    const provider: LlmProvider = new FakeLlmProvider(['']);

    expect(await collect(provider.stream(messages))).toEqual([]);
  });
});
