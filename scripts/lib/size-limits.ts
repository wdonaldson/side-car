/**
 * How long a source file may be (F00 T097, ADR-0025). A file that every change edits is where merge conflicts come from, and a long one is
 * usually that. Past WARN_LINES ESLint warns; past ERROR_LINES it fails, unless the file is listed below with the task that splits it.
 * Lines are counted as `wc -l` counts them. Tests, stories and generated indexes are not source for this purpose (see SIZE_IGNORES).
 *
 * This file is read by eslint.config.js, so it stays erasable TypeScript (no enums, no parameter properties).
 */
export const WARN_LINES = 400;
export const ERROR_LINES = 600;

/**
 * The source files allowed past ERROR_LINES, each with the task that splits it. To ask for an exception, add a line here that names a task
 * from tasks.md and say why in the PR; remove the line in the PR that does the split. One line each, apart from each other, so two PRs
 * removing two lines do not conflict.
 */
export const SIZE_EXCEPTIONS: Readonly<Record<string, string>> = {
  'packages/shared/src/api.ts': 'T084',

  'mocks/ado/src/server.ts': 'T096',

  'mocks/github/src/server.ts': 'T096',

  'server/src/sections/storage/migrations/index.ts': 'T090',

  'server/src/sections/connectors/adapters/github/pull-request.ts': 'T098',
};

/** Where the limits apply: the source of the app, its packages, the mocks and the scripts. */
export const SIZE_FILES = ['server/src/**/*.{ts,tsx}', 'web/src/**/*.{ts,tsx}', 'packages/*/src/**/*.{ts,tsx}', 'mocks/*/src/**/*.{ts,tsx}', 'scripts/**/*.ts'];

/** What is not counted: tests, stories, fixtures, the end-to-end specs and what a tool built. */
export const SIZE_IGNORES = ['**/*.test.{ts,tsx}', '**/*.stories.tsx', '**/test/**', '**/e2e/**', '**/dist/**', '**/*.d.ts'];
