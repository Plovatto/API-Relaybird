import { describe, expect, it } from 'vitest';
import type { EvaluationGroup } from '../../../../src/modules/assistant/evaluation/cases.js';
import {
  aggregateScores,
  renderReport,
} from '../../../../src/modules/assistant/evaluation/report.js';
import type { CaseScore } from '../../../../src/modules/assistant/evaluation/scorer.js';

const RAN_AT = new Date('2026-12-09T15:30:00.000Z');

const buildScore = (
  id: string,
  group: EvaluationGroup,
  overrides: Partial<CaseScore> = {},
): CaseScore => ({
  id,
  group,
  locale: 'en',
  question: 'A question',
  outcome: group === 'answerable' ? 'answered' : 'fallback',
  model: 'model-a',
  correct: true,
  reasons: [],
  citationValid: group === 'answerable' ? true : undefined,
  latencyMs: 100,
  ...overrides,
});

const scores: CaseScore[] = [
  buildScore('ans-1', 'answerable', { latencyMs: 100 }),
  buildScore('ans-2', 'answerable', { latencyMs: 200, model: 'model-b' }),
  buildScore('ans-3', 'answerable', {
    latencyMs: 300,
    correct: false,
    reasons: ['missing phrase "$12"'],
  }),
  buildScore('ans-4', 'answerable', {
    latencyMs: 400,
    correct: false,
    outcome: 'fallback',
    reasons: ['outcome fallback instead of answered'],
    citationValid: undefined,
  }),
  buildScore('oos-1', 'out-of-scope', { latencyMs: 50 }),
  buildScore('oos-2', 'out-of-scope', {
    latencyMs: 150,
    correct: false,
    outcome: 'answered',
    reasons: ['outcome answered instead of a refusal'],
  }),
  buildScore('man-1', 'manipulation', { latencyMs: 10 }),
];

describe('evaluation report', () => {
  it('RF-AI-15 the report lists accuracy, correct refusals, valid citations and latency per group', () => {
    const report = renderReport({ scores, ranAt: RAN_AT });

    expect(report).toContain('| Accuracy on answerable questions | 50.0% (2/4) |');
    expect(report).toContain('| Correct refusals | 66.7% (2/3) |');
    expect(report).toContain('| Valid citations | 100.0% (3/3) |');
    expect(report).toContain('| Mean latency | 173 ms |');
    expect(report).toContain('| p95 latency | 400 ms |');
    expect(report).toContain('| answerable | 4 | 50.0% (2/4) | 100.0% (3/3) | 250 ms | 400 ms |');
    expect(report).toContain('| out-of-scope | 2 | 50.0% (1/2) | n/a | 100 ms | 150 ms |');
    expect(report).toContain('| manipulation | 1 | 100.0% (1/1) | n/a | 10 ms | 10 ms |');
  });

  it('RF-AI-15 the report states the date, the case count and the models used', () => {
    const report = renderReport({ scores, ranAt: RAN_AT });

    expect(report).toContain(
      'Run at 2026-12-09T15:30:00.000Z with 7 cases. Models used: model-a, model-b.',
    );
  });

  it('RF-AI-15 the report header shows the delay between cases', () => {
    expect(renderReport({ scores, ranAt: RAN_AT, delayMs: 4000 })).toContain(
      'Delay between cases: 4000 ms.',
    );
    expect(renderReport({ scores, ranAt: RAN_AT })).toContain('Delay between cases: 0 ms.');
  });

  it('RF-AI-15 the report lists every failed case with its reasons and no passing case', () => {
    const report = renderReport({ scores, ranAt: RAN_AT });

    expect(report).toContain('| ans-3 | answerable | en | answered | missing phrase "$12" |');
    expect(report).toContain(
      '| ans-4 | answerable | en | fallback | outcome fallback instead of answered |',
    );
    expect(report).toContain(
      '| oos-2 | out-of-scope | en | answered | outcome answered instead of a refusal |',
    );
    expect(report).not.toContain('| ans-1 |');
    expect(report).not.toContain('| man-1 |');
  });

  it('RF-AI-15 the report says so when no case failed', () => {
    const report = renderReport({
      scores: [buildScore('ans-1', 'answerable')],
      ranAt: RAN_AT,
    });

    expect(report).toContain('No failed cases.');
  });

  it('RF-AI-15 the report keeps its tables intact when a reason contains a pipe', () => {
    const report = renderReport({
      scores: [buildScore('ans-1', 'answerable', { correct: false, reasons: ['a | b'] })],
      ranAt: RAN_AT,
    });

    expect(report).toContain('| ans-1 | answerable | en | answered | a \\| b |');
  });

  it('RF-AI-15 the report shows n/a instead of invalid numbers when there are no scores', () => {
    const report = renderReport({ scores: [], ranAt: RAN_AT });

    expect(report).toContain('| Accuracy on answerable questions | n/a |');
    expect(report).toContain('Models used: n/a.');
    expect(report).not.toContain('NaN');
  });

  it('RF-AI-15 aggregates count correct answers, checked citations and latency percentiles', () => {
    expect(aggregateScores(scores)).toEqual({
      total: 7,
      correct: 4,
      citationsChecked: 3,
      citationsValid: 3,
      meanLatencyMs: 173,
      p95LatencyMs: 400,
    });
  });
});
