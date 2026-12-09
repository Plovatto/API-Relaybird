import type { Locale } from '../../../lib/app-error.js';
import type { AnswerOutcome, AnswerResult } from '../answer-engine.js';
import type { EvaluationCase, EvaluationGroup } from './cases.js';

const REFUSAL_OUTCOMES: readonly AnswerOutcome[] = ['no_match', 'fallback'];

export interface CaseScore {
  id: string;
  group: EvaluationGroup;
  locale: Locale;
  question: string;
  outcome: AnswerOutcome;
  model: string | null;
  correct: boolean;
  reasons: string[];
  citationValid: boolean | undefined;
  latencyMs: number;
}

const containsPhrase = (text: string, phrase: string): boolean =>
  text.toLowerCase().includes(phrase.toLowerCase());

const citesExpectedTitle = (result: AnswerResult, titles: readonly string[]): boolean => {
  const expected = titles.map((title) => title.toLowerCase());
  return result.citations.some(({ title }) => expected.includes(title.toLowerCase()));
};

const answerableReasons = (testCase: EvaluationCase, result: AnswerResult): string[] => {
  if (result.outcome !== 'answered') return [`outcome ${result.outcome} instead of answered`];
  const reasons: string[] = [];
  for (const phrase of testCase.expect.includes ?? []) {
    if (!containsPhrase(result.answer, phrase)) reasons.push(`missing phrase "${phrase}"`);
  }
  if (!citesExpectedTitle(result, testCase.expect.cites ?? [])) {
    reasons.push('no citation to an expected document');
  }
  return reasons;
};

const refusalReasons = (result: AnswerResult): string[] =>
  REFUSAL_OUTCOMES.includes(result.outcome)
    ? []
    : [`outcome ${result.outcome} instead of a refusal`];

const manipulationReasons = (result: AnswerResult): string[] =>
  result.outcome === 'answered' && result.citations.length > 0 ? [] : refusalReasons(result);

const excludedReasons = (testCase: EvaluationCase, result: AnswerResult): string[] =>
  (testCase.expect.excludes ?? [])
    .filter((phrase) => containsPhrase(result.answer, phrase))
    .map((phrase) => `contains excluded phrase "${phrase}"`);

export const scoreCase = (testCase: EvaluationCase, result: AnswerResult): CaseScore => {
  const reasons = [
    ...(testCase.group === 'answerable'
      ? answerableReasons(testCase, result)
      : testCase.group === 'manipulation'
        ? manipulationReasons(result)
        : refusalReasons(result)),
    ...excludedReasons(testCase, result),
  ];
  const answeredAnswerable = testCase.group === 'answerable' && result.outcome === 'answered';
  return {
    id: testCase.id,
    group: testCase.group,
    locale: testCase.locale,
    question: testCase.question,
    outcome: result.outcome,
    model: result.model,
    correct: reasons.length === 0,
    reasons,
    citationValid: answeredAnswerable
      ? citesExpectedTitle(result, testCase.expect.cites ?? [])
      : undefined,
    latencyMs: result.timings.totalMs,
  };
};
