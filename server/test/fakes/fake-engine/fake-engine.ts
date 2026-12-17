// A fake review engine: it implements only the contract (`@prdash/contracts`), so adding it to the engine registry is the
// whole of its integration (AC-F00-2.3, ADR-0013). It lives in the test tree and is registered only by a test registration.
// Distinct from the mock engine (`mocks/engine`), which is scenario-driven and ships for `npm run dev:mock`: this one has no
// scenario file, answers every PR the same way, and can be told to fail, so a test can see a registered engine go through the
// worker's review path and be charged and recorded like any other.

import { REVIEW_ENGINE_CONTRACT_VERSION, type ReviewEngine, type RunOutcome, type Usage } from '@prdash/contracts';
import type { EngineUnderTest } from '@prdash/contracts/kits/review-engine';

export const FAKE_ENGINE_ID = 'fake-engine';
export const FAKE_MODEL = 'fake-model';
export const TURNS = 3;
export const MICROS_PER_TURN = 1_000;
export const FINDINGS = [
  { path: 'src/index.ts', line: 3, severity: 'info', title: 'Unused import', body: 'The import on line 3 is never used.' },
  { path: 'src/index.ts', line: 9, severity: 'warn', title: 'Missing await', body: 'The promise on line 9 is not awaited.' },
];

export interface FakeEngineOptions {
  /** `false` reports no dollar figure (a local model or a subscription). Default true. */
  metered?: boolean;
  /** How the run ends. Default `ok`. */
  outcome?: 'ok' | 'error';
}

export function createFakeReviewEngine(options: FakeEngineOptions = {}): ReviewEngine {
  const metered = options.metered ?? true;
  const usage = (turns: number): Usage => ({
    byModel: { [FAKE_MODEL]: { in: 100 * turns, out: 10 * turns, cacheRead: 0, cacheWrite: 0, micros: metered ? MICROS_PER_TURN * turns : null } },
    turns,
    wallMs: turns,
    apiMs: null,
    costMicros: metered ? MICROS_PER_TURN * turns : null,
    costBasis: metered ? 'computed-list-price' : 'none',
    billing: metered ? 'api-key' : 'local-compute',
  });

  return {
    id: FAKE_ENGINE_ID,
    contract: 'review-engine',
    contractVersion: REVIEW_ENGINE_CONTRACT_VERSION,
    describe: () => ({
      displayName: 'Fake engine',
      meters: { tokens: metered, dollars: metered, turns: true },
      sandbox: { readOnlyTools: true, ignoresRepoConfig: true, toolNetwork: 'none' },
      readsWorkspace: false,
    }),
    probe: () => Promise.resolve({ installed: true, version: '0.0.0', billing: metered ? 'api-key' : 'local-compute', flagsOk: true, detail: 'fake' }),
    estimate: () => Promise.resolve({ p50Micros: metered ? MICROS_PER_TURN * TURNS : null, p90Micros: metered ? MICROS_PER_TURN * TURNS * 2 : null, turnsP90: TURNS, wallMsP90: 100, basis: 'heuristic', sampleSize: 0, billing: metered ? 'api-key' : 'local-compute' }),
    run(_input, limits, emit, signal): Promise<RunOutcome> {
      const turns = Math.min(TURNS, limits.maxTurns);
      if (signal.aborted) return Promise.resolve({ kind: 'error', transient: true, message: 'cancelled', usage: usage(0) });
      for (let n = 1; n <= turns; n++) emit({ t: 'turn', n });
      if (options.outcome === 'error') return Promise.resolve({ kind: 'error', transient: false, message: 'the fake engine was told to fail', usage: usage(turns) });
      return Promise.resolve({ kind: 'ok', findings: FINDINGS, usage: usage(turns), raw: JSON.stringify(FINDINGS) });
    },
    canary: () => Promise.resolve({ passed: true, checks: [{ name: 'fake', passed: true, detail: 'nothing to check' }] }),
  };
}

/** What the contract kit needs to run against it. */
export const fakeEngineUnderTest = (options: FakeEngineOptions = {}): EngineUnderTest => ({ engine: createFakeReviewEngine(options) });
