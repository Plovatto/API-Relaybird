import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/', 'coverage/', 'drizzle/'] },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      globals: globals.node,
      parserOptions: {
        projectService: {
          allowDefaultProject: ['eslint.config.js', 'test/fixtures/workers/*.mjs'],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    files: ['src/**/*.ts'],
    ignores: ['src/database/**', 'src/**/*.repository.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '(^|/)database/schema(/[^/]+)?$',
              importNames: [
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
              ],
              message:
                'Business tables are queried only inside src/database and *.repository.ts, through scoped(db, organizationId).',
            },
            {
              regex: '(^|/)database/client[.]js$',
              importNames: ['schema'],
              message:
                'The schema namespace exposes the business tables: query them only inside src/database and *.repository.ts.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['**/*.js'],
    ...tseslint.configs.disableTypeChecked,
  },
  prettier,
);
