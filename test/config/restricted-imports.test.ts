import { ESLint, Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import { z } from '../../src/lib/zod.js';

const ConfigSchema = z.object({ rules: z.record(z.string(), z.unknown()).optional() });

const eslint = new ESLint();

const restrictedImportMessages = async (filePath: string, code: string): Promise<string[]> => {
  const config = ConfigSchema.parse(await eslint.calculateConfigForFile(filePath));
  const entry = config.rules?.['no-restricted-imports'];
  if (entry === undefined) return [];
  const messages = new Linter().verify(
    code,
    [
      {
        files: ['**/*.ts'],
        languageOptions: { parser: tseslint.parser },
        rules: { 'no-restricted-imports': entry as Linter.RuleEntry },
      },
    ],
    filePath,
  );
  return messages.map((message) => message.message);
};

const serviceFile = 'src/modules/organizations/example.service.ts';

describe('business table import rule', { timeout: 30_000 }, () => {
  it.each([
    'memberships',
    'invites',
    'auditEvents',
    'documents',
    'faqEntries',
    'chunks',
    'kbVersions',
    'assistantSettings',
    'answerCache',
    'usageCounters',
    'widgetSettings',
    'visitors',
    'conversations',
    'messages',
    'citations',
    'unansweredQuestions',
    'exports',
    'stripeEvents',
    'webhookEndpoints',
    'webhookDeliveries',
  ])('SEG-01 blocks importing %s in a service file', async (table) => {
    const found = await restrictedImportMessages(
      serviceFile,
      `import { ${table} } from '../../database/schema/index.js';`,
    );

    expect(found).toHaveLength(1);
  });

  it('SEG-01 blocks importing a business table from its own schema file', async () => {
    const found = await restrictedImportMessages(
      serviceFile,
      "import { memberships } from '../../database/schema/memberships.js';",
    );

    expect(found).toHaveLength(1);
  });

  it('SEG-01 blocks reaching the tables through the schema namespace', async () => {
    const found = await restrictedImportMessages(
      serviceFile,
      "import { schema } from '../../database/client.js';",
    );

    expect(found).toHaveLength(1);
  });

  it('allows tables that carry no organization data and the Database type in a service file', async () => {
    const found = await restrictedImportMessages(
      serviceFile,
      [
        "import { organizations, users } from '../../database/schema/index.js';",
        "import type { Database } from '../../database/client.js';",
      ].join('\n'),
    );

    expect(found).toEqual([]);
  });

  it.each([
    'src/modules/organizations/organizations.repository.ts',
    'src/database/scoped.ts',
    'src/database/schema/audit-events.ts',
  ])('allows business tables in %s', async (filePath) => {
    const found = await restrictedImportMessages(
      filePath,
      "import { memberships } from '../../database/schema/index.js';",
    );

    expect(found).toEqual([]);
  });
});
