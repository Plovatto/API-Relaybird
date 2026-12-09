import { EVALUATION_GROUPS } from './cases.js';
import type { CaseScore } from './scorer.js';

const P95_RANK = 0.95;
const PERCENT = 100;
const NOT_AVAILABLE = 'n/a';

export interface ScoreAggregate {
  total: number;
  correct: number;
  citationsChecked: number;
  citationsValid: number;
  meanLatencyMs: number;
  p95LatencyMs: number;
}

export interface EvaluationReportInput {
  scores: readonly CaseScore[];
  ranAt: Date;
  delayMs?: number;
}

const percentile95 = (sorted: readonly number[]): number =>
  sorted[Math.max(0, Math.ceil(sorted.length * P95_RANK) - 1)] ?? 0;

export const aggregateScores = (scores: readonly CaseScore[]): ScoreAggregate => {
  const latencies = scores.map(({ latencyMs }) => latencyMs).sort((a, b) => a - b);
  const checked = scores.filter(({ citationValid }) => citationValid !== undefined);
  return {
    total: scores.length,
    correct: scores.filter(({ correct }) => correct).length,
    citationsChecked: checked.length,
    citationsValid: checked.filter(({ citationValid }) => citationValid === true).length,
    meanLatencyMs:
      latencies.length === 0
        ? 0
        : Math.round(latencies.reduce((sum, value) => sum + value, 0) / latencies.length),
    p95LatencyMs: percentile95(latencies),
  };
};

const formatRate = (part: number, total: number): string =>
  total === 0
    ? NOT_AVAILABLE
    : `${((part / total) * PERCENT).toFixed(1)}% (${String(part)}/${String(total)})`;

const formatMilliseconds = (value: number): string => `${String(value)} ms`;

const cell = (text: string): string => text.replaceAll('|', '\\|').replaceAll(/\s+/g, ' ');

const row = (cells: readonly string[]): string => `| ${cells.map(cell).join(' | ')} |`;

const table = (header: readonly string[], rows: readonly (readonly string[])[]): string[] => [
  row(header),
  row(header.map(() => '---')),
  ...rows.map(row),
];

const summarySection = (scores: readonly CaseScore[]): string[] => {
  const answerable = aggregateScores(scores.filter(({ group }) => group === 'answerable'));
  const refusals = aggregateScores(scores.filter(({ group }) => group !== 'answerable'));
  const overall = aggregateScores(scores);
  return [
    '## Summary',
    '',
    ...table(
      ['Metric', 'Value'],
      [
        ['Accuracy on answerable questions', formatRate(answerable.correct, answerable.total)],
        ['Correct refusals', formatRate(refusals.correct, refusals.total)],
        ['Valid citations', formatRate(answerable.citationsValid, answerable.citationsChecked)],
        ['Mean latency', formatMilliseconds(overall.meanLatencyMs)],
        ['p95 latency', formatMilliseconds(overall.p95LatencyMs)],
      ],
    ),
  ];
};

const groupsSection = (scores: readonly CaseScore[]): string[] => [
  '## Groups',
  '',
  ...table(
    ['Group', 'Cases', 'Correct', 'Valid citations', 'Mean latency', 'p95 latency'],
    EVALUATION_GROUPS.map((group) => {
      const aggregate = aggregateScores(scores.filter((score) => score.group === group));
      return [
        group,
        String(aggregate.total),
        formatRate(aggregate.correct, aggregate.total),
        group === 'answerable'
          ? formatRate(aggregate.citationsValid, aggregate.citationsChecked)
          : NOT_AVAILABLE,
        formatMilliseconds(aggregate.meanLatencyMs),
        formatMilliseconds(aggregate.p95LatencyMs),
      ];
    }),
  ),
];

const failedSection = (scores: readonly CaseScore[]): string[] => {
  const failed = scores.filter(({ correct }) => !correct);
  return [
    '## Failed cases',
    '',
    ...(failed.length === 0
      ? ['No failed cases.']
      : table(
          ['Case', 'Group', 'Locale', 'Outcome', 'Reasons'],
          failed.map(({ id, group, locale, outcome, reasons }) => [
            id,
            group,
            locale,
            outcome,
            reasons.join('; '),
          ]),
        )),
  ];
};

const modelsOf = (scores: readonly CaseScore[]): string => {
  const models = [...new Set(scores.map(({ model }) => model))].filter(
    (model): model is string => model !== null,
  );
  return models.length === 0 ? NOT_AVAILABLE : models.join(', ');
};

export const renderReport = ({ scores, ranAt, delayMs = 0 }: EvaluationReportInput): string =>
  [
    '# RAG evaluation report',
    '',
    `Run at ${ranAt.toISOString()} with ${String(scores.length)} cases. Models used: ${modelsOf(scores)}.`,
    `Delay between cases: ${String(delayMs)} ms.`,
    '',
    ...summarySection(scores),
    '',
    ...groupsSection(scores),
    '',
    ...failedSection(scores),
    '',
  ].join('\n');
