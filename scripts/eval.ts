import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Logger } from 'pino';
import { parseEnv, type Env } from '../src/config/env.js';
import { createLogger } from '../src/config/logger.js';
import { createDatabase, createPool, type Database } from '../src/database/client.js';
import { systemClock, type Clock } from '../src/lib/clock.js';
import { isMainModule } from '../src/lib/main-module.js';
import { createLlmProvider } from '../src/llm/factory.js';
import type { LlmProvider } from '../src/llm/types.js';
import { createAnswerEngine } from '../src/modules/assistant/answer-engine.js';
import { loadEvaluationCases } from '../src/modules/assistant/evaluation/cases.js';
import { renderReport } from '../src/modules/assistant/evaluation/report.js';
import { runEvaluationCases } from '../src/modules/assistant/evaluation/runner.js';
import type { CaseScore } from '../src/modules/assistant/evaluation/scorer.js';
import { findOrganizationBySlug } from '../src/modules/organizations/organizations.repository.js';
import { DEMO_DEFAULT_SLUG } from './seed.js';

export const EVALUATION_CASES_DIRECTORY = fileURLToPath(new URL('../eval/', import.meta.url));
export const EVALUATION_REPORT_PATH = fileURLToPath(new URL('../eval/report.md', import.meta.url));

export interface EvalDeps {
  db: Database;
  llm: LlmProvider;
  logger: Logger;
  provider: Env['LLM_PROVIDER'];
  platformDailyLlmLimit: number;
  platformDailyEmbedLimit: number;
  allowFake?: boolean;
  delayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  slug?: string;
  clock?: Clock;
  casesDirectory?: string;
  reportPath?: string;
}

export interface EvalResult {
  organizationId: string;
  scores: CaseScore[];
  report: string;
  reportPath: string;
}

export const runEvaluation = async (deps: EvalDeps): Promise<EvalResult> => {
  const {
    db,
    llm,
    logger,
    provider,
    platformDailyLlmLimit,
    platformDailyEmbedLimit,
    allowFake = false,
    delayMs = 0,
    sleep,
    slug = DEMO_DEFAULT_SLUG,
    clock = systemClock,
    casesDirectory = EVALUATION_CASES_DIRECTORY,
    reportPath = EVALUATION_REPORT_PATH,
  } = deps;
  if (provider === 'fake' && !allowFake) {
    throw new Error(
      'the evaluation needs a real LLM provider; pass --allow-fake to use the fake one',
    );
  }
  const organization = await findOrganizationBySlug(db, slug);
  if (!organization?.isDemo || organization.deletedAt !== null) {
    throw new Error('the demo organization was not found; run npm run db:seed first');
  }
  const cases = await loadEvaluationCases(casesDirectory);
  const engine = createAnswerEngine({
    db,
    llm,
    clock,
    logger,
    limits: { platformDailyLlmLimit, platformDailyEmbedLimit },
  });
  const scores = await runEvaluationCases(
    {
      engine,
      organizationId: organization.id,
      delayMs,
      ...(sleep === undefined ? {} : { sleep }),
    },
    cases,
  );
  const report = renderReport({ scores, ranAt: clock(), delayMs });
  await mkdir(dirname(reportPath), { recursive: true });
  await writeFile(reportPath, report, 'utf8');
  logger.info(
    {
      organizationId: organization.id,
      cases: scores.length,
      correct: scores.filter(({ correct }) => correct).length,
    },
    'evaluation report written',
  );
  return { organizationId: organization.id, scores, report, reportPath };
};

const DELAY_FLAG = '--delay-ms=';

export const parseDelayMs = (argv: readonly string[]): number => {
  const flag = argv.find((argument) => argument.startsWith(DELAY_FLAG));
  if (flag === undefined) return 0;
  const value = flag.slice(DELAY_FLAG.length);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error('--delay-ms must be a non-negative integer number of milliseconds');
  }
  return Number(value);
};

const runFromEnvironment = async (): Promise<void> => {
  const delayMs = parseDelayMs(process.argv);
  const env = parseEnv(process.env);
  const pool = createPool(env.DATABASE_URL);
  try {
    await runEvaluation({
      db: createDatabase(pool),
      llm: createLlmProvider(env),
      logger: createLogger({ level: env.LOG_LEVEL }),
      provider: env.LLM_PROVIDER,
      platformDailyLlmLimit: env.PLATFORM_DAILY_LLM_LIMIT,
      platformDailyEmbedLimit: env.PLATFORM_DAILY_EMBED_LIMIT,
      allowFake: process.argv.includes('--allow-fake'),
      delayMs,
      ...(env.DEMO_ORG_SLUG === undefined ? {} : { slug: env.DEMO_ORG_SLUG }),
    });
  } finally {
    await pool.end();
  }
};

if (isMainModule(import.meta.url)) {
  await runFromEnvironment();
}
