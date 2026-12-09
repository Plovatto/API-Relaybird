import { setTimeout as pause } from 'node:timers/promises';
import type { AnswerEngine } from '../answer-engine.js';
import type { EvaluationCase } from './cases.js';
import { scoreCase, type CaseScore } from './scorer.js';

export interface EvaluationRunDeps {
  engine: Pick<AnswerEngine, 'answer'>;
  organizationId: string;
  delayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export const runEvaluationCases = async (
  { engine, organizationId, delayMs = 0, sleep = pause }: EvaluationRunDeps,
  cases: readonly EvaluationCase[],
): Promise<CaseScore[]> => {
  const scores: CaseScore[] = [];
  for (const [index, testCase] of cases.entries()) {
    if (index > 0 && delayMs > 0) await sleep(delayMs);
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
