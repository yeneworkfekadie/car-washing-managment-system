import { defineConfig } from 'vitest/config';

// E2E config — includes only the live-stack acceptance suite.
export default defineConfig({
  test: {
    include: ['tests/e2e/**/*.test.ts'],
    testTimeout: 180_000,
    hookTimeout: 60_000,
  },
});
