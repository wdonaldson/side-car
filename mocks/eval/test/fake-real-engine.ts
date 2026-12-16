import { readFileSync } from 'node:fs';
import type { ReviewEngine } from '@prdash/contracts';
import { createMockEngine } from '@prdash/mock-engine';

/**
 * Stands in for a real engine module in the CLI tests: it is the mock engine under another id, so nothing here ever
 * calls a model. `createEngine` is the whole interface the harness asks of an engine module.
 */
export function createEngine(): ReviewEngine {
  const scenario = JSON.parse(readFileSync(new URL('../../scenarios/default.json', import.meta.url), 'utf8')) as unknown;
  const mock = createMockEngine({ scenario, stepMs: 0 });
  return { ...mock, id: 'fake-real', estimate: (i, h) => mock.estimate(i, h) } as ReviewEngine;
}
