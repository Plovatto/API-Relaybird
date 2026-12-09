import { describe, expect, it } from 'vitest';
import { LlmProviderError, LlmRateLimitError } from '../../src/llm/errors.js';
import { GROQ_CHAT_URL, GroqProvider } from '../../src/llm/groq-provider.js';
import type { LlmMessage } from '../../src/llm/types.js';

const API_KEY = 'gsk-secret-key';
const MODEL = 'llama-3.3-70b-versatile';
const OPTIONS = { maxOutputTokens: 400, temperature: 0.2 };
const MESSAGES: LlmMessage[] = [
  { role: 'system', content: 'Be brief.' },
  { role: 'user', content: 'Hi' },
];

const event = (content: string): string =>
  `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;

const sseResponse = (reads: string[]): Response => {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const read of reads) {
        controller.enqueue(encoder.encode(read));
      }
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
};

const recordingFetch = (respond: () => Response | Promise<Response>) => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (url: string, init: RequestInit): Promise<Response> => {
    calls.push({ url, init });
    return Promise.resolve(respond());
  };
  return { fetchImpl, calls };
};

const providerFor = (fetchImpl: (url: string, init: RequestInit) => Promise<Response>) =>
  new GroqProvider({ apiKey: API_KEY, model: MODEL, fetch: fetchImpl });

const collectError = async (provider: GroqProvider): Promise<unknown> => {
  try {
    await provider.complete(MESSAGES, OPTIONS);
  } catch (error) {
    return error;
  }
  return undefined;
};

describe('GroqProvider', () => {
  it('RF-AI-13 the request has the model, messages, stream, max_tokens and temperature', async () => {
    const { fetchImpl, calls } = recordingFetch(() =>
      sseResponse([event('ok'), 'data: [DONE]\n\n']),
    );

    await providerFor(fetchImpl).complete(MESSAGES, OPTIONS);

    const [call] = calls;
    expect(call?.url).toBe(GROQ_CHAT_URL);
    expect(call?.init.method).toBe('POST');
    expect(call?.init.headers).toMatchObject({ authorization: `Bearer ${API_KEY}` });
    expect(JSON.parse(call?.init.body as string)).toEqual({
      model: MODEL,
      messages: MESSAGES,
      stream: true,
      max_tokens: 400,
      temperature: 0.2,
    });
  });

  it('RF-AI-13 the abort signal is forwarded to fetch', async () => {
    const controller = new AbortController();
    const { fetchImpl, calls } = recordingFetch(() => sseResponse(['data: [DONE]\n\n']));

    await providerFor(fetchImpl).complete(MESSAGES, { ...OPTIONS, signal: controller.signal });

    expect(calls[0]?.init.signal).toBe(controller.signal);
  });

  it('RF-AI-13 server-sent events split across reads are parsed', async () => {
    const whole = event('Hel') + event('lo') + 'data: [DONE]\n\n';
    const reads = [whole.slice(0, 20), whole.slice(20, 55), whole.slice(55)];
    const { fetchImpl } = recordingFetch(() => sseResponse(reads));

    const parts: string[] = [];
    for await (const part of providerFor(fetchImpl).stream(MESSAGES, OPTIONS)) {
      parts.push(part);
    }

    expect(parts.join('')).toBe('Hello');
  });

  it('RF-AI-13 events separated by carriage returns and newlines are parsed', async () => {
    const crlf = event('a').replaceAll('\n', '\r\n') + event('b').replaceAll('\n', '\r\n');
    const { fetchImpl } = recordingFetch(() => sseResponse([crlf]));

    await expect(providerFor(fetchImpl).complete(MESSAGES, OPTIONS)).resolves.toBe('ab');
  });

  it('RF-AI-13 the [DONE] marker ends the stream', async () => {
    const { fetchImpl } = recordingFetch(() =>
      sseResponse([event('one'), 'data: [DONE]\n\n', event('ignored')]),
    );

    await expect(providerFor(fetchImpl).complete(MESSAGES, OPTIONS)).resolves.toBe('one');
  });

  it('RF-AI-13 a stream that ends without [DONE] still returns the text', async () => {
    const { fetchImpl } = recordingFetch(() => sseResponse([event('tail').trimEnd()]));

    await expect(providerFor(fetchImpl).complete(MESSAGES, OPTIONS)).resolves.toBe('tail');
  });

  it('RF-AI-13 empty deltas and role-only events are skipped', async () => {
    const roleOnly = `data: ${JSON.stringify({ choices: [{ delta: { role: 'assistant' } }] })}\n\n`;
    const { fetchImpl } = recordingFetch(() =>
      sseResponse([roleOnly, event(''), event('x'), 'data: [DONE]\n\n']),
    );

    await expect(providerFor(fetchImpl).complete(MESSAGES, OPTIONS)).resolves.toBe('x');
  });

  it('SEG-11 a Groq 429 maps to LlmRateLimitError with retry-after', async () => {
    const { fetchImpl } = recordingFetch(
      () => new Response('slow down', { status: 429, headers: { 'retry-after': '7' } }),
    );

    const error = await collectError(providerFor(fetchImpl));

    expect(error).toBeInstanceOf(LlmRateLimitError);
    expect((error as LlmRateLimitError).retryAfterMs).toBe(7000);
  });

  it('SEG-11 a Groq 429 without retry-after has no delay', async () => {
    const { fetchImpl } = recordingFetch(() => new Response('slow down', { status: 429 }));

    const error = await collectError(providerFor(fetchImpl));

    expect((error as LlmRateLimitError).retryAfterMs).toBeUndefined();
  });

  it('SEG-11 a Groq 500 maps to LlmProviderError with the status only', async () => {
    const { fetchImpl } = recordingFetch(() => new Response('boom body', { status: 500 }));

    const error = await collectError(providerFor(fetchImpl));

    expect(error).toBeInstanceOf(LlmProviderError);
    expect((error as LlmProviderError).status).toBe(500);
    expect((error as LlmProviderError).message).not.toContain('boom body');
  });

  it('SEG-11 a network failure maps to LlmProviderError without a status', async () => {
    const provider = providerFor(() => Promise.reject(new TypeError('fetch failed')));

    const error = await collectError(provider);

    expect(error).toBeInstanceOf(LlmProviderError);
    expect((error as LlmProviderError).status).toBeUndefined();
  });

  it('SEG-11 malformed event data maps to LlmProviderError', async () => {
    const { fetchImpl } = recordingFetch(() => sseResponse(['data: {not json\n\n']));

    await expect(providerFor(fetchImpl).complete(MESSAGES, OPTIONS)).rejects.toBeInstanceOf(
      LlmProviderError,
    );
  });

  it('SEG-11 the API key never appears in errors', async () => {
    const statuses = [401, 429, 500];
    for (const status of statuses) {
      const { fetchImpl } = recordingFetch(() => new Response(API_KEY, { status }));
      const error = await collectError(providerFor(fetchImpl));
      expect(JSON.stringify(error)).not.toContain(API_KEY);
      expect((error as Error).message).not.toContain(API_KEY);
    }
    const network = await collectError(providerFor(() => Promise.reject(new Error(API_KEY))));
    expect((network as Error).message).not.toContain(API_KEY);
  });
});
