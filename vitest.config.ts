import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: ['packages/*', 'server'],
    passWithNoTests: true,
  },
});
