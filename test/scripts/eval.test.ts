import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EVALUATION_CASES_DIRECTORY, runEvaluation, type EvalDeps } from '../../scripts/eval.js';
import { seedDemoOrganization } from '../../scripts/seed.js';
import { createLogger } from '../../src/config/logger.js';
import { organizations } from '../../src/database/schema/index.js';
import { FakeLlmProvider } from '../../src/llm/fake-provider.js';
import { loadEvaluationCases } from '../../src/modules/assistant/evaluation/cases.js';
import { MemoryStorage } from '../../src/storage/index.js';
import { sharedDb } from '../fixtures/app.js';
import { createFastPasswordHasher } from '../helpers/fast-password-hasher.js';
import { buildOrganization } from '../helpers/identity-rows.js';
import { captureLines } from '../helpers/log-capture.js';

const EVAL_TIMEOUT_MS = 120_000;
const PLATFORM_LIMIT = 100_000;

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true })));
});

const reportPathInTemporaryDirectory = async (): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), 'evaluation-report-'));
  directories.push(directory);
  return join(directory, 'nested', 'report.md');
};

const seedDemo = async (slug: string) => {
  await seedDemoOrganization({
    db: sharedDb(),
    storage: new MemoryStorage(),
    llm: new FakeLlmProvider(),
    logger: createLogger({ level: 'silent' }),
    passwordHasher: createFastPasswordHasher(),
    embedDailyLimit: PLATFORM_LIMIT,
    slug,
  });
};

const buildEvalDeps = async (
  slug: string,
  overrides: Partial<EvalDeps> = {},
): Promise<EvalDeps> => ({
  db: sharedDb(),
  llm: new FakeLlmProvider(),
  logger: createLogger({ level: 'silent' }),
  provider: 'fake',
  allowFake: true,
  platformDailyLlmLimit: PLATFORM_LIMIT,
  slug,
  reportPath: await reportPathInTemporaryDirectory(),
  ...overrides,
});

describe('evaluation script', () => {
  it(
    'RF-AI-15 running the evaluation against the seeded demo organization writes the report',
    async () => {
      await seedDemo('eval-demo-report');
      const deps = await buildEvalDeps('eval-demo-report');

      const result = await runEvaluation(deps);

      const cases = await loadEvaluationCases(EVALUATION_CASES_DIRECTORY);
      expect(result.scores.map(({ id }) => id)).toEqual(cases.map(({ id }) => id));
      expect(result.reportPath).toBe(deps.reportPath);
      const written = await readFile(result.reportPath, 'utf8');
      expect(written).toBe(result.report);
      expect(written).toContain('# RAG evaluation report');
      expect(written).toContain('| Accuracy on answerable questions |');
      expect(written).toContain('| Correct refusals |');
      expect(written).toContain('| Valid citations |');
      expect(written).toContain(`with ${String(cases.length)} cases`);
    },
    EVAL_TIMEOUT_MS,
  );

  it(
    'SEG-18 the evaluation logs carry counts only',
    async () => {
      await seedDemo('eval-demo-logs');
      const lines = captureLines();

      await runEvaluation(
        await buildEvalDeps('eval-demo-logs', {
          logger: createLogger({ level: 'info', destination: lines.destination }),
        }),
      );

      const output = lines.raw();
      expect(output).toContain('evaluation report written');
      expect(output).not.toContain('What time does the shop open on Saturday?');
      expect(output).not.toContain('Alder Street');
    },
    EVAL_TIMEOUT_MS,
  );

  it('RF-AI-15 the evaluation refuses the fake provider unless it is allowed', async () => {
    const deps = await buildEvalDeps('eval-demo-refused', { allowFake: false });

    await expect(runEvaluation(deps)).rejects.toThrow('--allow-fake');
    await expect(access(deps.reportPath ?? '')).rejects.toThrow();
  });

  it('RF-AI-15 the evaluation asks for the seed when the demo organization is missing', async () => {
    const deps = await buildEvalDeps('eval-demo-missing');

    await expect(runEvaluation(deps)).rejects.toThrow('npm run db:seed');
  });

  it('RF-AI-15 the evaluation never runs against a regular organization', async () => {
    await sharedDb()
      .insert(organizations)
      .values(buildOrganization({ slug: 'eval-regular-shop' }));
    const deps = await buildEvalDeps('eval-regular-shop');

    await expect(runEvaluation(deps)).rejects.toThrow('npm run db:seed');
  });
});
