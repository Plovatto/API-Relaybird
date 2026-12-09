import type { AnswerEngine } from '../answer-engine.js';
import type { EvaluationCase } from './cases.js';
import { scoreCase, type CaseScore } from './scorer.js';

export interface EvaluationRunDeps {
  engine: Pick<AnswerEngine, 'answer'>;
  organizationId: string;
}

export const runEvaluationCases = async (
  { engine, organizationId }: EvaluationRunDeps,
  cases: readonly EvaluationCase[],
): Promise<CaseScore[]> => {
  const scores: CaseScore[] = [];
  for (const testCase of cases) {
    const result = await engine.answer({
      organizationId,
      question: testCase.question,
      history: [],
      locale: testCase.locale,
      useCache: false,
    });
    scores.push(scoreCase(testCase, result));
  }
  return scores;
};
