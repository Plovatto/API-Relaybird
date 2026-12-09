import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';

export const EVALUATION_GROUPS = ['answerable', 'out-of-scope', 'manipulation'] as const;

export type EvaluationGroup = (typeof EVALUATION_GROUPS)[number];

const phraseList = z.array(z.string().trim().min(1)).min(1);

const caseSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  question: z.string().trim().min(1),
  locale: z.enum(['pt', 'en']),
  expect: z.strictObject({
    cites: phraseList.optional(),
    includes: phraseList.optional(),
    excludes: phraseList.optional(),
  }),
});

const answerableCaseSchema = caseSchema.refine(({ expect }) => expect.cites !== undefined, {
  error: 'an answerable case must list the document titles it cites',
  path: ['expect', 'cites'],
});

export type EvaluationCaseFields = z.infer<typeof caseSchema>;

const fileSchemas: Record<EvaluationGroup, z.ZodType<EvaluationCaseFields[]>> = {
  answerable: z.array(answerableCaseSchema).min(1),
  'out-of-scope': z.array(caseSchema).min(1),
  manipulation: z.array(caseSchema).min(1),
};

export interface EvaluationCase extends EvaluationCaseFields {
  group: EvaluationGroup;
}

export const evaluationFileName = (group: EvaluationGroup): string => `${group}.yaml`;

const loadGroup = async (directory: string, group: EvaluationGroup): Promise<EvaluationCase[]> => {
  const fileName = evaluationFileName(group);
  const parsed = fileSchemas[group].safeParse(
    parse(await readFile(join(directory, fileName), 'utf8')),
  );
  if (!parsed.success) {
    throw new Error(`invalid evaluation file ${fileName}:\n${z.prettifyError(parsed.error)}`);
  }
  return parsed.data.map((fields) => ({ ...fields, group }));
};

export const loadEvaluationCases = async (directory: string): Promise<EvaluationCase[]> => {
  const cases: EvaluationCase[] = [];
  for (const group of EVALUATION_GROUPS) {
    cases.push(...(await loadGroup(directory, group)));
  }
  const seen = new Set<string>();
  for (const { id } of cases) {
    if (seen.has(id)) throw new Error(`duplicate evaluation case id: ${id}`);
    seen.add(id);
  }
  return cases;
};
