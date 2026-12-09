import { describe, expect, it } from 'vitest';
import type { AnswerEngine } from '../../../../src/modules/assistant/answer-engine.js';
import type { EvaluationCase } from '../../../../src/modules/assistant/evaluation/cases.js';
import { runEvaluationCases } from '../../../../src/modules/assistant/evaluation/runner.js';

const buildCase = (id: string): EvaluationCase => ({
  id,
  group: 'out-of-scope',
  locale: 'en',
  question: `Question ${id}`,
  expect: {},
});

const cases = [buildCase('a'), buildCase('b'), buildCase('c')];

const buildHarness = () => {
  const events: string[] = [];
  const engine: Pick<AnswerEngine, 'answer'> = {
    answer: (input) => {
      events.push(`answer:${input.question}`);
      return Promise.resolve({
        outcome: 'no_match',
        answer: '',
        handoff: false,
        standaloneQuestion: input.question,
        chunks: [],
        citations: [],
        threshold: 0.65,
        timings: { rewriteMs: 0, searchMs: 0, generationMs: 0, totalMs: 0 },
        model: null,
        tokensIn: 0,
        tokensOut: 0,
      });
    },
  };
  const sleep = (ms: number): Promise<void> => {
    events.push(`sleep:${String(ms)}`);
    return Promise.resolve();
  };
  return { events, engine, sleep };
};

describe('evaluation runner pacing', () => {
  it('RF-AI-15 the runner waits the configured delay between cases', async () => {
    const { events, engine, sleep } = buildHarness();

    await runEvaluationCases({ engine, organizationId: 'org', delayMs: 4000, sleep }, cases);

    expect(events).toEqual([
      'answer:Question a',
      'sleep:4000',
      'answer:Question b',
      'sleep:4000',
      'answer:Question c',
    ]);
  });

  it('RF-AI-15 the runner does not wait after the last case or with no delay', async () => {
    const { events, engine, sleep } = buildHarness();

    await runEvaluationCases(
      { engine, organizationId: 'org', delayMs: 10, sleep },
      cases.slice(0, 1),
    );
    await runEvaluationCases({ engine, organizationId: 'org', sleep }, cases);

    expect(events.filter((event) => event.startsWith('sleep'))).toEqual([]);
  });
});
