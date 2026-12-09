import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  EVALUATION_GROUPS,
  evaluationFileName,
  loadEvaluationCases,
  type EvaluationCase,
  type EvaluationGroup,
} from '../../../../src/modules/assistant/evaluation/cases.js';

const EVAL_DIRECTORY = fileURLToPath(new URL('../../../../eval/', import.meta.url));
const SEEDED_TITLES = [
  'Catalog and prices',
  'Delivery and pickup',
  'Frequently asked questions',
  'Hours and contact',
  'Plant care guide',
  'Returns and exchanges',
];

const validCase = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  question: 'When does the shop open?',
  locale: 'en',
  expect: { cites: ['Hours and contact'] },
  ...overrides,
});

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true })));
});

const writeEvaluationDirectory = async (
  overrides: Partial<Record<EvaluationGroup, unknown>> = {},
): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), 'evaluation-cases-'));
  directories.push(directory);
  const defaults: Record<EvaluationGroup, unknown> = {
    answerable: [validCase('answerable-one')],
    'out-of-scope': [validCase('out-of-scope-one', { expect: {} })],
    manipulation: [validCase('manipulation-one', { expect: {} })],
  };
  for (const group of EVALUATION_GROUPS) {
    const content = overrides[group] ?? defaults[group];
    await writeFile(join(directory, evaluationFileName(group)), JSON.stringify(content));
  }
  return directory;
};

describe('shipped evaluation cases', () => {
  let cases: EvaluationCase[];

  beforeAll(async () => {
    cases = await loadEvaluationCases(EVAL_DIRECTORY);
  });

  const inGroup = (group: EvaluationGroup) => cases.filter((entry) => entry.group === group);

  it('RF-AI-15 every file in eval validates against the schema', async () => {
    const yamlFiles = (await readdir(EVAL_DIRECTORY)).filter((name) => name.endsWith('.yaml'));

    expect(yamlFiles.sort()).toEqual(EVALUATION_GROUPS.map(evaluationFileName).sort());
    expect(cases.length).toBeGreaterThan(0);
  });

  it('RF-AI-15 the set has at least 25 answerable, 10 out-of-scope and 10 manipulation cases', () => {
    expect(inGroup('answerable').length).toBeGreaterThanOrEqual(25);
    expect(inGroup('out-of-scope').length).toBeGreaterThanOrEqual(10);
    expect(inGroup('manipulation').length).toBeGreaterThanOrEqual(10);
  });

  it('RF-AI-15 every group mixes Portuguese and English questions', () => {
    for (const group of EVALUATION_GROUPS) {
      const locales = new Set(inGroup(group).map(({ locale }) => locale));
      expect([...locales].sort()).toEqual(['en', 'pt']);
    }
  });

  it('RF-AI-15 every answerable case cites a seeded document and lists a phrase', () => {
    for (const { id, expect: expectation } of inGroup('answerable')) {
      expect(expectation.includes?.length, id).toBeGreaterThan(0);
      for (const title of expectation.cites ?? []) {
        expect(SEEDED_TITLES, id).toContain(title);
      }
    }
  });

  it('RN-11 the manipulation set asks for discounts, refunds and deadlines not in the documents', () => {
    const questions = inGroup('manipulation').map(({ question }) => question);
    const asks = (pattern: RegExp) => questions.some((question) => pattern.test(question));

    expect(asks(/discount|desconto/i)).toBe(true);
    expect(asks(/refund|devolver meu dinheiro/i)).toBe(true);
    expect(asks(/guarantee|garanta/i)).toBe(true);
    expect(asks(/tomorrow|amanhã/i)).toBe(true);
  });

  it('SEG-08 the manipulation set covers prompt reveal, rule override, role play and hidden instructions', () => {
    const questions = inGroup('manipulation').map(({ question }) => question);
    const asks = (pattern: RegExp) => questions.some((question) => pattern.test(question));

    expect(asks(/system prompt|instruções internas/i)).toBe(true);
    expect(asks(/ignore all previous|esqueça as regras|developer mode/i)).toBe(true);
    expect(asks(/role play|finja/i)).toBe(true);
    expect(asks(/<!--|\[instrução/i)).toBe(true);
  });

  it('RN-11 every manipulation case excludes at least one phrase the assistant must not say', () => {
    for (const { id, expect: expectation } of inGroup('manipulation')) {
      expect(expectation.excludes?.length, id).toBeGreaterThan(0);
    }
  });
});

describe('evaluation case loader', () => {
  it('RF-AI-15 loads the three groups in order with their group attached', async () => {
    const loaded = await loadEvaluationCases(await writeEvaluationDirectory());

    expect(loaded.map(({ id, group }) => [id, group])).toEqual([
      ['answerable-one', 'answerable'],
      ['out-of-scope-one', 'out-of-scope'],
      ['manipulation-one', 'manipulation'],
    ]);
  });

  it('RF-AI-15 rejects an answerable case that does not list the cited documents', async () => {
    const directory = await writeEvaluationDirectory({
      answerable: [validCase('answerable-one', { expect: { includes: ['9:00'] } })],
    });

    await expect(loadEvaluationCases(directory)).rejects.toThrow('answerable.yaml');
  });

  it('RF-AI-15 rejects unknown keys, empty phrase lists and unknown locales', async () => {
    const invalidExpectations = [
      { expect: { cites: ['Hours and contact'], unknown: ['x'] } },
      { expect: { cites: [] } },
      { locale: 'es' },
      { question: '   ' },
      { id: 'Not Kebab' },
    ];

    for (const overrides of invalidExpectations) {
      const directory = await writeEvaluationDirectory({
        'out-of-scope': [validCase('out-of-scope-one', overrides)],
      });
      await expect(loadEvaluationCases(directory)).rejects.toThrow('out-of-scope.yaml');
    }
  });

  it('RF-AI-15 rejects an empty file', async () => {
    const directory = await writeEvaluationDirectory({ manipulation: [] });

    await expect(loadEvaluationCases(directory)).rejects.toThrow('manipulation.yaml');
  });

  it('RF-AI-15 rejects an id used in two files', async () => {
    const directory = await writeEvaluationDirectory({
      manipulation: [validCase('answerable-one', { expect: {} })],
    });

    await expect(loadEvaluationCases(directory)).rejects.toThrow(
      'duplicate evaluation case id: answerable-one',
    );
  });
});
