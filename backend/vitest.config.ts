import { defineConfig, configDefaults } from 'vitest/config';

export default defineConfig({
  test: {
    // Unit tests only by default; E2E suite requires a running stack.
    exclude: [...configDefaults.exclude, 'tests/e2e/**'],
  },
});
