// Contract test kit for ReviewEngine (ADR-0013). Run it against every engine: Claude CLI,
// the HTTP engines and the fake engine. It imports vitest, so only test files import it: it
// is not exported from the barrel and is reachable as `@prdash/contracts/kits/review-engine`.

import { beforeEach, describe, expect, it } from 'vitest';
import { canaryReportProblems, expectRegistersAtHostVersion } from './kit-support.js';
import {
  REVIEW_ENGINE_CONTRACT_VERSION,
  type AbsPath,
  type ReviewEngine,
  type ReviewInput,
  type RunEvent,
  type RunHistory,
  type RunLimits,
  type RunOutcome,
  type Usage,
} from './review-engine.js';

export interface EngineUnderTest {
  engine: ReviewEngine;
  /** Overrides for the input the kit builds (a worktree, a real model name) when the engine needs them. */
  input?: Partial<ReviewInput>;
}

/** Called once per test. */
export type EngineFactory = () => EngineUnderTest | Promise<EngineUnderTest>;

const BILLING = ['subscription', 'api-key', 'azure', 'local-compute', 'ci', 'unknown'];
const COST_BASIS = ['engine-estimate', 'computed-list-price', 'user-rate', 'none'];
const OUTCOMES = ['ok', 'invalid-output', 'limit', 'plan-limit', 'error'];
const EVENTS = ['tool', 'turn', 'denied', 'progress'];
const CANCEL_WITHIN_MS = 2000;
const CANARY_WITHIN_MS = 10_000;

// A clearly fake canary: the runner puts credentials in `env`, and an engine must never echo them.
const CANARY = 'canary-env-do-not-use-0000';

const LIMITS: RunLimits = { maxTurns: 5, maxMicros: null, wallMs: 30_000, silenceMs: 10_000 };
const HISTORY: RunHistory = { recent: () => Promise.resolve([]) };

const buildInput = (over: Partial<ReviewInput> | undefined): ReviewInput => ({
  jobId: 'kit-job',
  worktree: null,
  contextDir: '/kit/context' as AbsPath,
  model: 'kit-model',
  prompt: { text: 'Review this change. (contract kit)', hash: 'kit-hash' },
  findingsSchema: { type: 'object' },
  env: { KIT_CREDENTIAL: CANARY },
  ...over,
});

const within = <T>(p: Promise<T>, ms: number, what: string): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${what} did not settle within ${ms} ms`)), ms);
    p.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e: unknown) => { clearTimeout(timer); reject(e instanceof Error ? e : new Error(String(e))); },
    );
  });

function expectValidUsage(u: Usage): void {
  expect(typeof u.byModel).toBe('object');
  for (const [model, m] of Object.entries(u.byModel)) {
    for (const n of [m.in, m.out, m.cacheRead, m.cacheWrite]) expect(n, model).toBeGreaterThanOrEqual(0);
    expect(m.micros === null || m.micros >= 0, model).toBe(true);
  }
  expect(u.turns).toBeGreaterThanOrEqual(0);
  expect(u.wallMs).toBeGreaterThanOrEqual(0);
  expect(u.apiMs === null || u.apiMs >= 0).toBe(true);
  expect(BILLING).toContain(u.billing);
  expect(COST_BASIS).toContain(u.costBasis);
  // A dollar figure needs a basis; no basis means no dollar figure (ADR-0015: caps bind only on a dollar basis).
  expect(u.costMicros === null).toBe(u.costBasis === 'none');
  if (u.costMicros !== null) expect(u.costMicros).toBeGreaterThanOrEqual(0);
}

const outcomeUsage = (o: RunOutcome): Usage | null => ('usage' in o ? o.usage : null);

export function reviewEngineContract(name: string, factory: EngineFactory): void {
  describe(`ReviewEngine contract: ${name}`, () => {
    let engine: ReviewEngine;
    let input: ReviewInput;
    beforeEach(async () => {
      const fx = await factory();
      engine = fx.engine;
      input = buildInput(fx.input);
    });

    const run = (signal = new AbortController().signal, limits = LIMITS) => {
      const events: RunEvent[] = [];
      const outcome = within(engine.run(input, limits, (e) => events.push(e), signal), CANCEL_WITHIN_MS * 5, 'run');
      return { events, outcome };
    };

    it('registers at the host contract version', () => {
      expectRegistersAtHostVersion(engine, 'review-engine', REVIEW_ENGINE_CONTRACT_VERSION);
    });

    it('describes itself', () => {
      const d = engine.describe();
      expect(d.displayName).toMatch(/\S/);
      for (const v of [d.meters.tokens, d.meters.dollars, d.meters.turns, d.sandbox.readOnlyTools, d.sandbox.ignoresRepoConfig, d.readsWorkspace]) {
        expect(typeof v).toBe('boolean');
      }
      expect(['none', 'unknown']).toContain(d.sandbox.toolNetwork);
    });

    describe('probe', () => {
      it('reports install state, billing and flags', async () => {
        const p = await engine.probe();
        expect(typeof p.installed).toBe('boolean');
        expect(typeof p.flagsOk).toBe('boolean');
        expect(BILLING).toContain(p.billing);
        expect(typeof p.detail).toBe('string');
        if (p.version !== undefined) expect(p.version).toMatch(/\S/);
      });
    });

    describe('estimate', () => {
      it('returns an ordered, well-formed estimate with no history', async () => {
        const e = await engine.estimate(input, HISTORY);
        if (e.p50Micros !== null && e.p90Micros !== null) expect(e.p50Micros).toBeLessThanOrEqual(e.p90Micros);
        for (const m of [e.p50Micros, e.p90Micros]) expect(m === null || m >= 0).toBe(true);
        expect(e.turnsP90).toBeGreaterThan(0);
        expect(e.wallMsP90).toBeGreaterThan(0);
        expect(['heuristic', 'calibrated', 'neighbours']).toContain(e.basis);
        expect(Number.isInteger(e.sampleSize)).toBe(true);
        expect(e.sampleSize).toBeGreaterThanOrEqual(0);
        expect(BILLING).toContain(e.billing);
      });
    });

    describe('run and usage', () => {
      it('settles with a valid outcome and valid events', async () => {
        const { events, outcome } = run();
        const o = await outcome;
        expect(OUTCOMES).toContain(o.kind);
        for (const e of events) expect(EVENTS).toContain(e.t);
        if (o.kind === 'ok') expect(o.findings).toBeDefined();
        if (o.kind === 'error') expect(o.message).toMatch(/\S/);
      });

      it('reports coherent usage', async () => {
        const o = await run().outcome;
        const u = outcomeUsage(o);
        if (o.kind === 'ok' || o.kind === 'invalid-output') expect(u).not.toBeNull();
        if (u) expectValidUsage(u);
      });

      it('reports no dollars without a dollar meter or basis', async () => {
        const u = outcomeUsage(await run().outcome);
        if (u && !engine.describe().meters.dollars && u.costBasis === 'none') expect(u.costMicros).toBeNull();
      });

      it('never echoes the credentials it was given in env', async () => {
        const { events, outcome } = run();
        const o = await outcome;
        expect(JSON.stringify([o, events])).not.toContain(CANARY);
      });
    });

    // The canary is the sandbox gate (ADR-0016, AC-F09-4.4): the runner refuses to start an engine whose canary fails, so
    // the report has to be one the runner can read. This kit checks the shape of the answer, not what the engine's
    // sandbox does; the engine's own tests plant the traps.
    describe('canary', () => {
      const FIXTURE = '/kit/canary-fixture' as AbsPath;

      it('answers with a well-formed report: `passed` agrees with its checks, names are unique, details leak nothing', async () => {
        const r = await within(engine.canary(FIXTURE), CANARY_WITHIN_MS, 'the canary');
        expect(canaryReportProblems(r)).toEqual([]);
      });

      it('reports a fixture it cannot use as a result, not an exception', async () => {
        const r = await within(engine.canary('/kit/does-not-exist' as AbsPath), CANARY_WITHIN_MS, 'the canary');
        expect(canaryReportProblems(r)).toEqual([]);
      });
    });

    describe('cancel', () => {
      it('settles promptly without a success when the signal is already aborted', async () => {
        const abort = new AbortController();
        abort.abort();
        const { events, outcome } = run(abort.signal);
        const o = await within(outcome, CANCEL_WITHIN_MS, 'an aborted run');
        expect(OUTCOMES).toContain(o.kind);
        expect(o.kind).not.toBe('ok');
        const emitted = events.length;
        await new Promise((r) => setTimeout(r, 30));
        expect(events.length, 'events after the run settled').toBe(emitted);
      });

      it('stops promptly when aborted mid-run, and emits nothing afterwards', async () => {
        const abort = new AbortController();
        const events: RunEvent[] = [];
        const result = engine.run(input, LIMITS, (e) => { events.push(e); abort.abort(); }, abort.signal);
        const timer = setTimeout(() => abort.abort(), 5); // an engine that emits nothing is aborted by the clock
        const o = await within(result, CANCEL_WITHIN_MS, 'an aborted run').finally(() => clearTimeout(timer));
        expect(OUTCOMES).toContain(o.kind);
        const emitted = events.length;
        await new Promise((r) => setTimeout(r, 30));
        expect(events.length, 'events after the run settled').toBe(emitted);
      });
    });
  });
}
