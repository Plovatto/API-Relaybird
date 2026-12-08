import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test-pg/**/*.test.ts'],
    environment: 'node',
    passWithNoTests: true,
    fileParallelism: false,
  },
});
