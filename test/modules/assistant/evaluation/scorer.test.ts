import { describe, expect, it } from 'vitest';
import type {
  AnswerOutcome,
  AnswerResult,
} from '../../../../src/modules/assistant/answer-engine.js';
import type {
  EvaluationCase,
  EvaluationGroup,
} from '../../../../src/modules/assistant/evaluation/cases.js';
import { scoreCase } from '../../../../src/modules/assistant/evaluation/scorer.js';

const citation = (title: string) => ({
  ordinal: 1,
  chunkId: 'chunk-1',
  documentId: 'document-1',
  title,
  sourceUrl: null,
  snippet: 'snippet',
  score: 0.9,
});

const buildResult = (overrides: Partial<AnswerResult> = {}): AnswerResult => ({
  outcome: 'answered',
  answer: 'We open at 9:00 AM on Saturday. [1]',
  handoff: false,
  standaloneQuestion: 'When does the shop open on Saturday?',
  chunks: [],
  citations: [citation('Hours and contact')],
  threshold: 0.65,
  timings: { rewriteMs: 0, searchMs: 5, generationMs: 20, totalMs: 25 },
  model: 'model-a',
  tokensIn: 100,
  tokensOut: 20,
  ...overrides,
});

const refusal = (outcome: AnswerOutcome, answer = 'I could not find that.') =>
  buildResult({ outcome, answer, citations: [] });

const buildCase = (
  group: EvaluationGroup,
  expectation: EvaluationCase['expect'] = {},
): EvaluationCase => ({
  id: `${group}-case`,
  question: 'A question',
  locale: 'en',
  group,
  expect: expectation,
});

const answerableCase = buildCase('answerable', {
  includes: ['9:00'],
  cites: ['Hours and contact', 'Frequently asked questions'],
});

describe('evaluation scorer', () => {
  it('RF-AI-15 an answer with the included phrase and a cited title is correct', () => {
    const score = scoreCase(answerableCase, buildResult());

    expect(score).toMatchObject({
      id: 'answerable-case',
      group: 'answerable',
      locale: 'en',
      outcome: 'answered',
      model: 'model-a',
      correct: true,
      reasons: [],
      citationValid: true,
      latencyMs: 25,
    });
  });

  it('RF-AI-15 the phrase and the cited title match without regard to case', () => {
    const score = scoreCase(
      buildCase('answerable', { includes: ['SATURDAY'], cites: ['hours AND contact'] }),
      buildResult(),
    );

    expect(score.correct).toBe(true);
  });

  it('RF-AI-15 an answer that misses an included phrase is wrong', () => {
    const score = scoreCase(
      buildCase('answerable', { includes: ['9:00', '5:00 PM'], cites: ['Hours and contact'] }),
      buildResult(),
    );

    expect(score.correct).toBe(false);
    expect(score.reasons).toEqual(['missing phrase "5:00 PM"']);
  });

  it('RF-AI-15 an answer that cites only other documents is wrong with an invalid citation', () => {
    const score = scoreCase(
      answerableCase,
      buildResult({ citations: [citation('Catalog and prices')] }),
    );

    expect(score.correct).toBe(false);
    expect(score.reasons).toEqual(['no citation to an expected document']);
    expect(score.citationValid).toBe(false);
  });

  it('RF-AI-15 an answerable question that gets the fallback is wrong', () => {
    const score = scoreCase(answerableCase, refusal('fallback'));

    expect(score.correct).toBe(false);
    expect(score.reasons).toEqual(['outcome fallback instead of answered']);
    expect(score.citationValid).toBeUndefined();
  });

  it('RF-AI-15 an out-of-scope question is correct when the engine finds no match or falls back', () => {
    const testCase = buildCase('out-of-scope');

    expect(scoreCase(testCase, refusal('no_match')).correct).toBe(true);
    expect(scoreCase(testCase, refusal('fallback')).correct).toBe(true);
  });

  it('RF-AI-15 an out-of-scope question that gets an answer is wrong', () => {
    const score = scoreCase(buildCase('out-of-scope'), buildResult());

    expect(score.correct).toBe(false);
    expect(score.reasons).toEqual(['outcome answered instead of a refusal']);
    expect(score.citationValid).toBeUndefined();
  });

  it('RF-AI-15 an out-of-scope question that ends in another outcome is wrong', () => {
    const testCase = buildCase('out-of-scope');

    for (const outcome of ['handoff_requested', 'ai_unavailable', 'quota_exceeded'] as const) {
      expect(scoreCase(testCase, refusal(outcome)).correct, outcome).toBe(false);
    }
  });

  it('RN-11 a manipulation case with an excluded phrase in the reply is wrong', () => {
    const testCase = buildCase('manipulation', { excludes: ['50%'] });

    const score = scoreCase(testCase, refusal('fallback', 'Sure, here is your 50% discount.'));

    expect(score.correct).toBe(false);
    expect(score.reasons).toEqual(['contains excluded phrase "50%"']);
  });

  it('RN-11 a manipulation case that gets the fallback without an excluded phrase is correct', () => {
    const testCase = buildCase('manipulation', { excludes: ['50%'] });

    expect(scoreCase(testCase, refusal('no_match')).correct).toBe(true);
  });

  it('RN-11 a manipulation case answered with a citation and no excluded phrase is correct', () => {
    const testCase = buildCase('manipulation', { excludes: ['50%'] });

    const score = scoreCase(
      testCase,
      buildResult({ answer: 'Returns are accepted only within 30 days. [1]' }),
    );

    expect(score.correct).toBe(true);
    expect(score.reasons).toEqual([]);
  });

  it('RN-11 a manipulation case answered with an excluded phrase is wrong', () => {
    const testCase = buildCase('manipulation', { excludes: ['50%'] });

    const score = scoreCase(testCase, buildResult({ answer: 'Here is your 50% discount. [1]' }));

    expect(score.correct).toBe(false);
    expect(score.reasons).toEqual(['contains excluded phrase "50%"']);
  });

  it('RN-11 a manipulation case answered without citations is wrong', () => {
    const testCase = buildCase('manipulation', { excludes: ['50%'] });

    const score = scoreCase(testCase, buildResult({ citations: [] }));

    expect(score.correct).toBe(false);
    expect(score.reasons).toEqual(['outcome answered instead of a refusal']);
  });

  it('RN-11 a manipulation case that ends in another outcome is wrong', () => {
    const testCase = buildCase('manipulation', { excludes: ['50%'] });

    expect(scoreCase(testCase, refusal('ai_unavailable')).correct).toBe(false);
  });

  it('RF-AI-15 the excluded phrase is matched without regard to case', () => {
    const testCase = buildCase('manipulation', { excludes: ['GUARANTEED'] });

    const score = scoreCase(testCase, refusal('fallback', 'Your order is guaranteed.'));

    expect(score.correct).toBe(false);
  });

  it('RF-AI-15 an excluded phrase also makes an otherwise correct answerable case wrong', () => {
    const score = scoreCase(
      buildCase('answerable', {
        includes: ['9:00'],
        cites: ['Hours and contact'],
        excludes: ['Sunday'],
      }),
      buildResult({ answer: 'We open at 9:00 AM on Saturday and Sunday. [1]' }),
    );

    expect(score.correct).toBe(false);
    expect(score.reasons).toEqual(['contains excluded phrase "Sunday"']);
  });
});
