import { describe, expect, it, vi } from 'vitest';
import { ChatChain, type ChatCandidate } from '../../src/llm/chat-chain.js';
import { LlmCallBudgetError, LlmProviderError, LlmRateLimitError } from '../../src/llm/errors.js';
import type { ChatOptions, LlmMessage } from '../../src/llm/types.js';
import { createFakeTimers } from '../helpers/fake-timers.js';
import { waitUntil } from '../helpers/waiting.js';

const MESSAGES: LlmMessage[] = [{ role: 'user', content: 'What is the refund window?' }];
const OPTIONS: ChatOptions = { maxOutputTokens: 400, temperature: 0.2 };

interface Script {
  parts?: string[];
  failBefore?: Error;
  failAfter?: Error;
  hang?: boolean;
}

const scripted = (model: string, script: Script) => {
  const received: ChatOptions[] = [];
  const candidate: ChatCandidate = {
    model,
    provider: {
      stream: (_messages, options) => {
        if (options !== undefined) received.push(options);
        return (async function* () {
          await Promise.resolve();
          if (script.hang === true) {
            await new Promise<never>(() => undefined);
          }
          if (script.failBefore !== undefined) throw script.failBefore;
          for (const part of script.parts ?? []) {
            yield part;
          }
          if (script.failAfter !== undefined) throw script.failAfter;
        })();
      },
    },
  };
  return { candidate, received };
};

const collect = async (stream: AsyncIterable<string>, sink: string[] = []): Promise<string[]> => {
  for await (const part of stream) {
    sink.push(part);
  }
  return sink;
};

const failureOf = (promise: Promise<unknown>): Promise<unknown> =>
  promise.catch((caught: unknown) => caught);

describe('ChatChain', () => {
  it('RF-AI-13 the first model answers and onModel reports it', async () => {
    const first = scripted('model-a', { parts: ['Thirty ', 'days.'] });
    const second = scripted('model-b', { parts: ['unused'] });
    const reported: string[] = [];

    const parts = await collect(
      new ChatChain([first.candidate, second.candidate]).stream(MESSAGES, {
        ...OPTIONS,
        onModel: (model) => reported.push(model),
      }),
    );

    expect(parts).toEqual(['Thirty ', 'days.']);
    expect(reported).toEqual(['model-a']);
    expect(second.received).toHaveLength(0);
  });

  it('RF-AI-13 a 429 on the first model falls through to the next model', async () => {
    const first = scripted('model-a', { failBefore: new LlmRateLimitError(5000) });
    const second = scripted('model-b', { parts: ['from b'] });
    const reported: string[] = [];

    const parts = await collect(
      new ChatChain([first.candidate, second.candidate]).stream(MESSAGES, {
        ...OPTIONS,
        onModel: (model) => reported.push(model),
      }),
    );

    expect(parts).toEqual(['from b']);
    expect(reported).toEqual(['model-b']);
  });

  it.each([
    ['a 5xx', new LlmProviderError(503)],
    ['a network error', new LlmProviderError(undefined)],
  ])('RF-AI-13 %s falls through to the next model', async (_label, error) => {
    const first = scripted('model-a', { failBefore: error });
    const second = scripted('model-b', { parts: ['from b'] });

    const parts = await collect(
      new ChatChain([first.candidate, second.candidate]).stream(MESSAGES),
    );

    expect(parts).toEqual(['from b']);
  });

  it('RF-AI-13 a model that ends without any token is skipped', async () => {
    const first = scripted('model-a', { parts: [] });
    const second = scripted('model-b', { parts: ['from b'] });

    const parts = await collect(
      new ChatChain([first.candidate, second.candidate]).stream(MESSAGES),
    );

    expect(parts).toEqual(['from b']);
  });

  it('RF-AI-13 a model that sends no token in 8 s is skipped', async () => {
    const fake = createFakeTimers();
    const first = scripted('model-a', { hang: true });
    const second = scripted('model-b', { parts: ['from b'] });
    const reported: string[] = [];
    const chain = new ChatChain([first.candidate, second.candidate], { timers: fake.timers });

    const pending = collect(
      chain.stream(MESSAGES, { ...OPTIONS, onModel: (model) => reported.push(model) }),
    );
    await waitUntil(() => fake.active().length === 1);
    const delay = fake.fire();

    expect(delay).toBe(8000);
    expect(await pending).toEqual(['from b']);
    expect(reported).toEqual(['model-b']);
    expect(first.received[0]?.signal?.aborted).toBe(true);
  });

  it('RF-AI-13 the first-token timer is cancelled once a token arrives', async () => {
    const fake = createFakeTimers();
    const first = scripted('model-a', { parts: ['a'] });

    await collect(new ChatChain([first.candidate], { timers: fake.timers }).stream(MESSAGES));

    expect(fake.scheduledDelays()).toEqual([8000]);
    expect(fake.active()).toHaveLength(0);
  });

  it('RF-AI-13 an error after the first token ends with LlmProviderError and no other model', async () => {
    const first = scripted('model-a', { parts: ['partial'], failAfter: new LlmProviderError(500) });
    const second = scripted('model-b', { parts: ['unused'] });
    const sink: string[] = [];

    const failure = await failureOf(
      collect(new ChatChain([first.candidate, second.candidate]).stream(MESSAGES), sink),
    );

    expect(sink).toEqual(['partial']);
    expect(failure).toBeInstanceOf(LlmProviderError);
    expect(second.received).toHaveLength(0);
  });

  it('RF-AI-13 a rate limit after the first token also ends with LlmProviderError', async () => {
    const first = scripted('model-a', {
      parts: ['partial'],
      failAfter: new LlmRateLimitError(undefined),
    });
    const second = scripted('model-b', { parts: ['unused'] });

    const failure = await failureOf(
      collect(new ChatChain([first.candidate, second.candidate]).stream(MESSAGES)),
    );

    expect(failure).toBeInstanceOf(LlmProviderError);
    expect(failure).toMatchObject({ status: 429 });
    expect(second.received).toHaveLength(0);
  });

  it('RF-AI-13 every model failing raises LlmProviderError with the status only', async () => {
    const first = scripted('model-a', { failBefore: new LlmRateLimitError(1000) });
    const second = scripted('model-b', { failBefore: new LlmProviderError(503) });

    const failure = await failureOf(
      collect(new ChatChain([first.candidate, second.candidate]).stream(MESSAGES)),
    );

    expect(failure).toBeInstanceOf(LlmProviderError);
    expect(failure).toMatchObject({ status: 503 });
  });

  it('RF-AI-13 a chain without models raises LlmProviderError', async () => {
    const failure = await failureOf(collect(new ChatChain([]).stream(MESSAGES)));

    expect(failure).toBeInstanceOf(LlmProviderError);
  });

  it.each([400, 401, 403])(
    'RF-AI-13 a client error %i does not try the next model',
    async (status) => {
      const first = scripted('model-a', { failBefore: new LlmProviderError(status) });
      const second = scripted('model-b', { parts: ['unused'] });

      const failure = await failureOf(
        collect(new ChatChain([first.candidate, second.candidate]).stream(MESSAGES)),
      );

      expect(failure).toMatchObject({ status });
      expect(second.received).toHaveLength(0);
    },
  );

  it('RF-AI-13 a 404 on the first model falls through to the next model', async () => {
    const first = scripted('model-a', { failBefore: new LlmProviderError(404) });
    const second = scripted('model-b', { parts: ['hello'] });
    const answeringModels: string[] = [];

    const parts = await collect(
      new ChatChain([first.candidate, second.candidate]).stream(MESSAGES, {
        ...OPTIONS,
        onModel: (model) => {
          answeringModels.push(model);
        },
      }),
    );

    expect(parts).toEqual(['hello']);
    expect(answeringModels).toEqual(['model-b']);
  });

  it('RF-AI-13 a 404 on every model raises LlmProviderError with the status', async () => {
    const first = scripted('model-a', { failBefore: new LlmProviderError(404) });
    const second = scripted('model-b', { failBefore: new LlmProviderError(404) });

    const failure = await failureOf(
      collect(new ChatChain([first.candidate, second.candidate]).stream(MESSAGES)),
    );

    expect(failure).toMatchObject({ status: 404 });
  });

  it('RF-AI-06 the generation options reach each model and the caller abort stops the chain', async () => {
    const controller = new AbortController();
    const first = scripted('model-a', { hang: true });
    const second = scripted('model-b', { parts: ['unused'] });
    const fake = createFakeTimers();
    const chain = new ChatChain([first.candidate, second.candidate], { timers: fake.timers });

    const pending = failureOf(
      collect(chain.stream(MESSAGES, { ...OPTIONS, signal: controller.signal })),
    );
    await waitUntil(() => first.received.length === 1);
    controller.abort();
    fake.fire();
    const failure = await pending;

    expect(first.received[0]).toMatchObject({ maxOutputTokens: 400, temperature: 0.2 });
    expect(first.received[0]?.signal).not.toBe(controller.signal);
    expect(first.received[0]?.signal?.aborted).toBe(true);
    expect(failure).toBeInstanceOf(Error);
    expect(second.received).toHaveLength(0);
  });

  it('RF-AI-05 complete joins the parts of the answering model', async () => {
    const first = scripted('model-a', { failBefore: new LlmRateLimitError(undefined) });
    const second = scripted('model-b', { parts: ['Thirty ', 'days.'] });

    const answer = await new ChatChain([first.candidate, second.candidate]).complete(MESSAGES);

    expect(answer).toBe('Thirty days.');
  });

  it('RF-AI-05 a missing options argument uses the default temperature and token cap', async () => {
    const first = scripted('model-a', { parts: ['a'] });

    await collect(new ChatChain([first.candidate]).stream(MESSAGES));

    expect(first.received[0]).toMatchObject({ maxOutputTokens: 400, temperature: 0.2 });
  });

  it('SEG-11 a platform call is reserved before every model attempt', async () => {
    const first = scripted('model-a', { failBefore: new LlmRateLimitError(undefined) });
    const second = scripted('model-b', { parts: ['Thirty days.'] });
    const third = scripted('model-c', { parts: ['unused'] });
    const reserveAttempt = vi.fn(() => Promise.resolve(true));

    await new ChatChain([first.candidate, second.candidate, third.candidate]).complete(MESSAGES, {
      ...OPTIONS,
      reserveAttempt,
    });

    expect(reserveAttempt).toHaveBeenCalledTimes(2);
    expect(third.received).toHaveLength(0);
  });

  it('SEG-11 a refused reservation stops the chain before the model is called', async () => {
    const first = scripted('model-a', { failBefore: new LlmProviderError(503) });
    const second = scripted('model-b', { parts: ['unused'] });
    const reserveAttempt = vi
      .fn<() => Promise<boolean>>()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);

    const failure = await failureOf(
      new ChatChain([first.candidate, second.candidate]).complete(MESSAGES, {
        ...OPTIONS,
        reserveAttempt,
      }),
    );

    expect(failure).toBeInstanceOf(LlmCallBudgetError);
    expect(first.received).toHaveLength(1);
    expect(second.received).toHaveLength(0);
  });

  it('SEG-11 a deadline that fires while the reservation is pending sends no model request', async () => {
    const first = scripted('model-a', { parts: ['unused'] });
    const controller = new AbortController();
    let release: (granted: boolean) => void = () => undefined;
    const reserveAttempt = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          release = resolve;
        }),
    );

    const pending = failureOf(
      new ChatChain([first.candidate]).complete(MESSAGES, {
        ...OPTIONS,
        signal: controller.signal,
        reserveAttempt,
      }),
    );
    await waitUntil(() => reserveAttempt.mock.calls.length === 1);
    controller.abort();
    release(true);
    const failure = await pending;

    expect((failure as Error).name).toBe('AbortError');
    expect(first.received).toHaveLength(0);
  });
});
