import type { ReviewEngine, RunEvent, RunLimits, RunOutcome, Usage } from '@prdash/contracts';
import { REVIEW_ENGINE_CONTRACT_VERSION } from '@prdash/contracts';
import type { ResolvedCase } from '../src/case.js';
import { builtinPrompt } from '../src/prompt.js';
import type { RunOptions } from '../src/run.js';

export const LIMITS: RunLimits = { maxTurns: 50, maxMicros: null, wallMs: 600_000, silenceMs: 120_000 };

export const usage = (over: Partial<Usage> = {}): Usage => ({
  byModel: { m: { in: 1000, out: 100, cacheRead: 0, cacheWrite: 0, micros: 5000 } },
  turns: 2, wallMs: 4000, apiMs: null, costMicros: 5000, costBasis: 'computed-list-price', billing: 'api-key', ...over,
});

export function makeCase(over: Partial<ResolvedCase> = {}): ResolvedCase {
  return {
    id: 'case-1', category: 'bug', description: 'd', target: { repo: 'acme/x', number: 1 },
    pr: { title: 'A change', body: 'Does a thing.', files: [{ path: 'src/a.ts', patch: '@@ -1,1 +1,2 @@\n+x' }] },
    size: { files: 1, lines: 2 }, script: null,
    expect: { findings: [{ path: 'src/a.ts', line: 10, tolerance: 2, minSeverity: 'warning', summary: 'the bug' }] },
    ...over,
  };
}

export const finding = (over: Record<string, unknown> = {}) => ({ path: 'src/a.ts', line: 10, severity: 'error', title: 't', body: 'b', ...over });

/** An engine that answers with whatever `answer` says, and records how many times it ran. */
export function stubEngine(answer: (promptText: string, emit: (e: RunEvent) => void) => RunOutcome | unknown[]): ReviewEngine & { runs: number } {
  const e = {
    runs: 0,
    id: 'stub', contract: 'review-engine' as const, contractVersion: REVIEW_ENGINE_CONTRACT_VERSION,
    describe: () => ({ displayName: 'stub', meters: { tokens: true, dollars: true, turns: true }, sandbox: { readOnlyTools: true, ignoresRepoConfig: true, toolNetwork: 'none' as const }, readsWorkspace: false }),
    probe: () => Promise.resolve({ installed: true, billing: 'api-key' as const, flagsOk: true, detail: 'stub' }),
    estimate: () => Promise.resolve({ p50Micros: 1000, p90Micros: 2000, turnsP90: 3, wallMsP90: 1000, basis: 'heuristic' as const, sampleSize: 0, billing: 'api-key' as const }),
    run(input: { prompt: { text: string } }, _l: RunLimits, emit: (ev: RunEvent) => void): Promise<RunOutcome> {
      e.runs++;
      const r = answer(input.prompt.text, emit);
      return Promise.resolve(Array.isArray(r) ? { kind: 'ok', findings: r, usage: usage(), raw: JSON.stringify(r) } : (r as RunOutcome));
    },
    canary: () => Promise.resolve({ passed: true, checks: [] }),
  };
  return e as unknown as ReviewEngine & { runs: number };
}

export const options = (engine: ReviewEngine, over: Partial<RunOptions> = {}): RunOptions => ({
  engine, engineId: 'stub', model: 'm', prompt: builtinPrompt(), limits: LIMITS, strictInjection: true, ...over,
});
