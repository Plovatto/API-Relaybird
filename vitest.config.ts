import { defineConfig } from 'vitest/config';

const domainThreshold = { lines: 80, functions: 80, branches: 80, statements: 80 };

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      reporter: ['text-summary', 'lcov'],
      thresholds: {
        'src/modules/**': domainThreshold,
        'src/llm/**': domainThreshold,
      },
    },
  },
});
