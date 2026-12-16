import type { BillingSource, CostEstimate, RunOutcome, Usage } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import type { LedgerStore } from '@prdash/contracts';
import {
  combineCaps,
  createCostLedger,
  estimateRun,
  hardCeilingFromConfig,
  previewOverride,
  runLimits,
  type Admission,
  type CapSet,
  type CostLedger,
  type CostPolicy,
  type RunRequest,
} from '../domain/cost.js';

// AC-F00-9.3: every engine reports usage through one interface, estimates before running, records actuals
// after, and budgets are enforced before a run starts (ADR-0015, owner decisions 8 and 10).

const USD = 1_000_000;
const OWNER = '01HZZZZZZZZZZZZZZZZZZZZZZZ';
const HOUR = 3_600_000;
const DAY_START = Date.parse('2026-03-02T00:00:00Z');
const DAY_END = DAY_START + 24 * HOUR;
const T0 = DAY_START + 10 * HOUR; // 10:00

const usage = (over: Partial<Usage> = {}): Usage => ({
  byModel: {},
  turns: 5,
  wallMs: 60_000,
  apiMs: null,
  costMicros: 1 * USD,
  costBasis: 'computed-list-price',
  billing: 'api-key',
  ...over,
});
const subUsage = (over: Partial<Usage> = {}): Usage => usage({ costMicros: null, costBasis: 'none', billing: 'subscription', ...over });

const estimate = (p90: number | null, over: Partial<CostEstimate> = {}): CostEstimate => ({
  p50Micros: p90 === null ? null : Math.round(p90 / 2),
  p90Micros: p90,
  turnsP90: 10,
  wallMsP90: 120_000,
  basis: 'heuristic',
  sampleSize: 0,
  billing: 'api-key',
  ...over,
});
const subEstimate = (): CostEstimate => estimate(null, { billing: 'subscription' });

/**
 * The whole ledger behaviour suite, run against any `LedgerStore`: the in-memory store and the SQLite adapter must
 * be indistinguishable to the ledger (cost-ledger.test.ts runs it over both).
 */
export function costLedgerSuite(label: string, makeStore: () => LedgerStore): void {
describe.each([label])('the cost ledger over the %s store', () => {
  interface Harness {
    ledger: CostLedger;
    clock: { now: number };
    /** Caps set at a source, project or repo, by id; the resolver output for a run's path is built from these. */
    scoped: { source: Record<string, CapSet>; project: Record<string, CapSet>; repo: Record<string, CapSet> };
    store: LedgerStore;
  }
  function harness(global: CapSet = {}, options: Pick<CostPolicy, 'ceiling' | 'planLimitUnknownResetMs'> = {}): Harness {
    const clock = { now: T0 };
    const store = makeStore();
    const scoped: Harness['scoped'] = { source: {}, project: {}, repo: {} };
    const policy: CostPolicy = {
      ...options,
      capsFor: (scope) => ({
        global,
        ...(scoped.source[scope.source] ? { source: scoped.source[scope.source] } : {}),
        ...(scope.project !== undefined && scoped.project[scope.project] ? { project: scoped.project[scope.project] } : {}),
        ...(scoped.repo[scope.repo] ? { repo: scoped.repo[scope.repo] } : {}),
      }),
    };
    const ledger = createCostLedger({ store, ownerId: OWNER, policy: () => policy, now: () => clock.now, day: () => ({ start: DAY_START, end: DAY_END }) });
    return { ledger, clock, scoped, store };
  }

  let n = 0;
  const req = (over: Partial<RunRequest> = {}): RunRequest => ({
    runId: `run-${++n}`,
    prKey: 'contoso/web-app#101',
    scope: { source: 'github-contoso', project: 'web', repo: 'contoso/web-app' },
    estimate: estimate(1 * USD),
    trigger: 'unattended',
    ...over,
  });

  const reserved = (a: Admission): Extract<Admission, { kind: 'reserve' }> => {
    if (a.kind !== 'reserve') throw new Error(`expected a reservation, got ${a.kind}: ${a.reason.message}`);
    return a;
  };
  const waiting = (a: Admission): Extract<Admission, { kind: 'defer' }> => {
    if (a.kind !== 'defer') throw new Error(`expected a wait, got ${a.kind}`);
    return a;
  };
  const refused = (a: Admission): Extract<Admission, { kind: 'skip' }> => {
    if (a.kind !== 'skip') throw new Error(`expected a refusal, got ${a.kind}`);
    return a;
  };

  describe('estimates: P50 and P90 from history, with a fallback @AC-F00-9.3', () => {
    const heuristic = { p50Micros: 400_000, p90Micros: 900_000, turnsP90: 12, wallMsP90: 300_000 };
    const sample = (micros: number, over: Partial<Usage> = {}): Usage => usage({ costMicros: micros, ...over });

    it('falls back to the heuristic, named as such, when there is no history', () => {
      const e = estimateRun({ billing: 'api-key', heuristic, samePr: [], sameRepoModel: [] });
      expect(e).toMatchObject({ ...heuristic, basis: 'heuristic', sampleSize: 0, billing: 'api-key' });
    });

    it('still uses the heuristic with fewer than 10 runs for the repo and model', () => {
      const e = estimateRun({ billing: 'api-key', heuristic, samePr: [], sameRepoModel: Array.from({ length: 9 }, () => sample(100)) });
      expect(e.basis).toBe('heuristic');
      expect(e.p90Micros).toBe(900_000);
    });

    it('calibrates on 10 or more runs: P50 is the median, P90 the nearest rank', () => {
      const costs = [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000].map((c) => c * 1000);
      const e = estimateRun({ billing: 'api-key', heuristic, samePr: [], sameRepoModel: costs.map((c, i) => sample(c, { turns: i + 1, wallMs: (i + 1) * 1000 })) });
      expect(e).toMatchObject({ basis: 'calibrated', sampleSize: 10, p50Micros: 550_000, p90Micros: 900_000, turnsP90: 9, wallMsP90: 9000 });
    });

    it('prefers earlier runs on the same PR (neighbours), and widens a thin sample so P90 is above P50', () => {
      const e = estimateRun({ billing: 'api-key', heuristic, samePr: [sample(200_000)], sameRepoModel: Array.from({ length: 10 }, () => sample(5_000_000)) });
      expect(e).toMatchObject({ basis: 'neighbours', sampleSize: 1, p50Micros: 200_000 });
      expect(e.p90Micros).toBe(300_000);
      expect(e.p90Micros).toBeGreaterThan(e.p50Micros ?? 0);
    });

    it('ignores runs billed another way, so a billing-source change does not poison the estimate', () => {
      const wrong = Array.from({ length: 10 }, () => sample(9_000_000, { billing: 'azure' }));
      const e = estimateRun({ billing: 'api-key', heuristic, samePr: [], sameRepoModel: wrong });
      expect(e.basis).toBe('heuristic');
    });

    it('reports no dollars when the history has none (a subscription), but still turns and time', () => {
      const history = Array.from({ length: 10 }, (_, i) => subUsage({ turns: i + 1 }));
      const e = estimateRun({ billing: 'subscription', heuristic: { ...heuristic, p50Micros: null, p90Micros: null }, samePr: [], sameRepoModel: history });
      expect(e).toMatchObject({ basis: 'calibrated', p50Micros: null, p90Micros: null, turnsP90: 9, billing: 'subscription' });
    });

    it('always returns a well-formed range', () => {
      for (const e of [
        estimateRun({ billing: 'api-key', heuristic, samePr: [], sameRepoModel: [] }),
        estimateRun({ billing: 'api-key', heuristic, samePr: [sample(5), sample(5)], sameRepoModel: [] }),
      ]) {
        expect(e.p50Micros ?? 0).toBeLessThanOrEqual(e.p90Micros ?? 0);
        expect(e.turnsP90).toBeGreaterThan(0);
        expect(e.wallMsP90).toBeGreaterThan(0);
      }
    });
  });

  describe('caps combine by minimum along the scope path @AC-F00-9.3', () => {
    it('takes the lowest value among global, source, project and repo, and says which scope set it', () => {
      const c = combineCaps({ global: { dailyMicros: 5 * USD }, source: { dailyMicros: 4 * USD }, project: { dailyMicros: 3 * USD }, repo: { dailyMicros: 2 * USD } });
      expect(c.dailyMicros).toMatchObject({ value: 2 * USD, scope: 'repo' });
    });

    it('lets a lower scope tighten a cap but never raise it, and reports the ignored raise', () => {
      const c = combineCaps({ global: { runsPerDay: 20 }, repo: { runsPerDay: 50 }, project: { runsPerDay: 10 } });
      expect(c.runsPerDay).toMatchObject({ value: 10, scope: 'project' });
      expect(c.runsPerDay.ignored).toEqual([{ scope: 'repo', value: 50 }]);
    });

    it('treats a missing or null value as no cap at that scope', () => {
      const c = combineCaps({ global: { dailyMicros: null }, repo: { perRunMicros: 1 * USD } });
      expect(c.dailyMicros).toMatchObject({ value: null, scope: null });
      expect(c.perRunMicros).toMatchObject({ value: 1 * USD, scope: 'repo' });
    });

    it('keeps a hard ceiling from the config file over a Global "no cap"', () => {
      const ceiling = hardCeilingFromConfig({ dailyMicros: 20 * USD, runsPerDay: 100 });
      const c = combineCaps({ global: { dailyMicros: null, runsPerDay: 500 } }, ceiling);
      expect(c.dailyMicros).toMatchObject({ value: 20 * USD, scope: 'config-file' });
      expect(c.runsPerDay).toMatchObject({ value: 100, scope: 'config-file' });
    });

    it('cannot be raised by any scope: the ceiling is a separate argument, not a settings scope', () => {
      const ceiling = hardCeilingFromConfig({ dailyMicros: 20 * USD });
      const c = combineCaps({ global: { dailyMicros: 10 * USD }, repo: { dailyMicros: 90 * USD, ...({ ceiling: { dailyMicros: 999 * USD } } as object) } }, ceiling);
      expect(c.dailyMicros.value).toBe(10 * USD);
    });

    it('rejects a cap that is negative, fractional or not a number', () => {
      for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
        expect(() => combineCaps({ global: { dailyMicros: bad } }), String(bad)).toThrow(RangeError);
        expect(() => hardCeilingFromConfig({ runsPerDay: bad }), String(bad)).toThrow(RangeError);
      }
    });

    it('previews an override with the cost delta before it is saved', () => {
      const scoped = { global: { dailyMicros: 5 * USD, runsPerDay: 20 } };
      const tighter = previewOverride(scoped, null, 'repo', { dailyMicros: 2 * USD });
      expect(tighter.changes).toEqual([{ key: 'dailyMicros', before: 5 * USD, after: 2 * USD, scope: 'repo' }]);
      const raise = previewOverride(scoped, null, 'repo', { dailyMicros: 9 * USD });
      expect(raise.changes).toEqual([]); // a raise changes nothing
      expect(raise.effective.dailyMicros.ignored).toEqual([{ scope: 'repo', value: 9 * USD }]);
    });
  });

  describe('reserve at P90, settle after, release on cancel (API key) @AC-F00-9.3', () => {
    it('reserves the P90, not the P50, and counts it as spend straight away', () => {
      const h = harness({ dailyMicros: 5 * USD });
      const a = reserved(h.ledger.reserve(req({ estimate: estimate(2 * USD, { p50Micros: 1 * USD }) })));
      expect(a.reservedMicros).toBe(2 * USD);
      expect(h.ledger.snapshot(req().scope).spentTodayMicros).toBe(2 * USD);
    });

    it('refuses a run that would take the day over the cap, with a reason and the time it can run again', () => {
      const h = harness({ dailyMicros: 5 * USD });
      reserved(h.ledger.reserve(req({ estimate: estimate(4 * USD) })));
      const a = waiting(h.ledger.reserve(req({ estimate: estimate(2 * USD) })));
      expect(a.notBefore).toBe(DAY_END);
      expect(a.reason).toMatchObject({ code: 'daily-spend-cap', scope: 'global', limit: 5 * USD, used: 4 * USD, needed: 2 * USD });
      expect(a.reason.message).toMatch(/\$5\.00/);
      expect(a.reason.message).toMatch(/\$4\.00/);
      expect(a.reason.message).toMatch(/\$2\.00/);
    });

    it('holds the cap under concurrency: two runs cannot both see the same money left', () => {
      const h = harness({ dailyMicros: 5 * USD });
      const first = h.ledger.reserve(req({ estimate: estimate(3 * USD) }));
      const second = h.ledger.reserve(req({ estimate: estimate(3 * USD) }));
      expect([first.kind, second.kind]).toEqual(['reserve', 'defer']);
    });

    it('skips for good a run whose estimate is over the per-run cap, saying so', () => {
      const h = harness({ perRunMicros: 1 * USD });
      const a = refused(h.ledger.reserve(req({ estimate: estimate(1_500_000) })));
      expect(a.reason).toMatchObject({ code: 'per-run-cap', limit: 1 * USD, needed: 1_500_000 });
      expect(h.ledger.snapshot(req().scope).spentTodayMicros).toBe(0);
    });

    it('skips a run bigger than the whole daily cap, since waiting will not help', () => {
      const h = harness({ dailyMicros: 1 * USD });
      expect(refused(h.ledger.reserve(req({ estimate: estimate(2 * USD) }))).reason.code).toBe('estimate-over-daily-cap');
    });

    it('checks every scope on the path: a repo cap binds that repo only', () => {
      const h = harness();
      h.scoped.repo['contoso/web-app'] = { dailyMicros: 2 * USD };
      reserved(h.ledger.reserve(req({ estimate: estimate(1_500_000) })));
      const a = waiting(h.ledger.reserve(req({ estimate: estimate(1 * USD) })));
      expect(a.reason).toMatchObject({ code: 'daily-spend-cap', scope: 'repo', limit: 2 * USD });
      const other = req({ scope: { source: 'github-contoso', project: 'web', repo: 'contoso/other' } });
      reserved(h.ledger.reserve(other));
    });

    it('counts spend in a scope across everything under it (a source cap sees every repo)', () => {
      const h = harness();
      h.scoped.source['github-contoso'] = { dailyMicros: 3 * USD };
      reserved(h.ledger.reserve(req({ estimate: estimate(2 * USD), scope: { source: 'github-contoso', repo: 'contoso/a' } })));
      const a = waiting(h.ledger.reserve(req({ estimate: estimate(2 * USD), scope: { source: 'github-contoso', repo: 'contoso/b' } })));
      expect(a.reason).toMatchObject({ scope: 'source', used: 2 * USD });
      reserved(h.ledger.reserve(req({ estimate: estimate(2 * USD), scope: { source: 'ado-contoso', repo: 'contoso/c' } })));
    });

    it('enforces the hard ceiling even when Global has no cap', () => {
      const h = harness({ dailyMicros: null }, { ceiling: hardCeilingFromConfig({ dailyMicros: 3 * USD }) });
      reserved(h.ledger.reserve(req({ estimate: estimate(2 * USD) })));
      const a = waiting(h.ledger.reserve(req({ estimate: estimate(2 * USD) })));
      expect(a.reason).toMatchObject({ code: 'daily-spend-cap', scope: 'config-file', limit: 3 * USD });
      expect(a.reason.message).toMatch(/config file/i);
    });

    it('settles at the actual cost, in whole micro-USD, and releases the difference', () => {
      const h = harness({ dailyMicros: 5 * USD });
      const r = req({ estimate: estimate(2 * USD) });
      reserved(h.ledger.reserve(r));
      expect(h.ledger.settle(r.runId, usage({ costMicros: 1_234_567 }))).toEqual({ applied: true, chargedMicros: 1_234_567 });
      expect(h.ledger.snapshot(r.scope).spentTodayMicros).toBe(1_234_567);
      reserved(h.ledger.reserve(req({ estimate: estimate(3_700_000) })));
    });

    it('charges an overrun in full: the actual, not the cap', () => {
      const h = harness({ dailyMicros: 5 * USD });
      const r = req({ estimate: estimate(1 * USD) });
      reserved(h.ledger.reserve(r));
      expect(h.ledger.settle(r.runId, usage({ costMicros: 2 * USD })).chargedMicros).toBe(2 * USD);
      expect(h.ledger.snapshot(r.scope).spentTodayMicros).toBe(2 * USD);
    });

    it('never bills a run twice: a second settle, or a release after a settle, changes nothing @AC-F00-9.2', () => {
      const h = harness({ dailyMicros: 5 * USD });
      const r = req();
      reserved(h.ledger.reserve(r));
      h.ledger.settle(r.runId, usage({ costMicros: 1 * USD }));
      expect(h.ledger.settle(r.runId, usage({ costMicros: 1 * USD })).applied).toBe(false);
      h.ledger.release(r.runId);
      expect(h.ledger.snapshot(r.scope).spentTodayMicros).toBe(1 * USD);
    });

    it('releases the whole reservation when a run is cancelled', () => {
      const h = harness({ dailyMicros: 5 * USD });
      const r = req({ estimate: estimate(4 * USD) });
      reserved(h.ledger.reserve(r));
      h.ledger.release(r.runId);
      expect(h.ledger.snapshot(r.scope).spentTodayMicros).toBe(0);
      reserved(h.ledger.reserve(req({ estimate: estimate(4 * USD) })));
    });

    it('charges what a failed run used and releases a run that used nothing', () => {
      const h = harness({ dailyMicros: 5 * USD });
      const failed = req({ estimate: estimate(2 * USD) });
      const never = req({ estimate: estimate(2 * USD) });
      reserved(h.ledger.reserve(failed));
      reserved(h.ledger.reserve(never));
      const spent: RunOutcome = { kind: 'error', transient: true, message: 'overloaded', usage: usage({ costMicros: 300_000 }) };
      const nothing: RunOutcome = { kind: 'error', transient: true, message: 'cancelled', usage: null };
      h.ledger.finish(failed.runId, spent);
      h.ledger.finish(never.runId, nothing);
      expect(h.ledger.snapshot(failed.scope).spentTodayMicros).toBe(300_000);
    });

    it('keeps a lost run reserved as its charge, so a crash loop cannot get round a cap', () => {
      const h = harness({ dailyMicros: 3 * USD, concurrency: 1 });
      const lost = req({ estimate: estimate(2 * USD) });
      reserved(h.ledger.reserve(lost));
      h.ledger.markLost(lost.runId);
      expect(h.ledger.snapshot(lost.scope)).toMatchObject({ spentTodayMicros: 2 * USD, openRuns: 0 });
      expect(waiting(h.ledger.reserve(req({ estimate: estimate(2 * USD) }))).reason.code).toBe('daily-spend-cap');
      expect(() => h.ledger.settle('nope', usage())).toThrow(/unknown run/i);
    });

    it('refuses to reserve the same run twice', () => {
      const h = harness();
      const r = req();
      reserved(h.ledger.reserve(r));
      expect(() => h.ledger.reserve(r)).toThrow(/already/i);
    });

    it('keeps the books in an append-only ledger of reserve, settle, release and adjust rows', () => {
      const h = harness();
      const a = req(), b = req(), c = req();
      for (const r of [a, b, c]) h.ledger.reserve(r);
      h.ledger.settle(a.runId, usage());
      h.ledger.release(b.runId);
      h.ledger.markLost(c.runId);
      expect(h.store.read((tx) => tx.entries().map((e) => e.kind))).toEqual(['reserve', 'reserve', 'reserve', 'settle', 'release', 'adjust']);
    });

    it('does not admit anything when the dollar basis is unknown on a dollar-billed engine, unattended; a click may', () => {
      const h = harness({ dailyMicros: 5 * USD });
      const auto = refused(h.ledger.reserve(req({ estimate: estimate(null, { billing: 'api-key' }) })));
      expect(auto.reason.code).toBe('unknown-cost-basis');
      const click = reserved(h.ledger.reserve(req({ estimate: estimate(null, { billing: 'api-key' }), trigger: 'manual' })));
      expect(click.warnings).toContain('unknown-cost');
    });
  });

  describe('run-count, concurrency and per-PR caps @AC-F00-9.3', () => {
    it('waits for tomorrow when the daily run cap is reached', () => {
      const h = harness({ runsPerDay: 2 });
      reserved(h.ledger.reserve(req()));
      reserved(h.ledger.reserve(req()));
      const a = waiting(h.ledger.reserve(req()));
      expect(a).toMatchObject({ notBefore: DAY_END, reason: { code: 'daily-run-cap', limit: 2, used: 2 } });
    });

    it('waits only until a slot frees for the hourly cap', () => {
      const h = harness({ runsPerHour: 2 });
      reserved(h.ledger.reserve(req()));
      h.clock.now = T0 + 20 * 60_000;
      reserved(h.ledger.reserve(req()));
      h.clock.now = T0 + 30 * 60_000;
      const a = waiting(h.ledger.reserve(req()));
      expect(a.notBefore).toBe(T0 + HOUR);
      expect(a.reason.code).toBe('hourly-run-cap');
      h.clock.now = T0 + HOUR;
      reserved(h.ledger.reserve(req()));
    });

    it('caps runs per PR per day', () => {
      const h = harness({ runsPerPrPerDay: 1 });
      reserved(h.ledger.reserve(req({ prKey: 'contoso/web-app#101' })));
      expect(waiting(h.ledger.reserve(req({ prKey: 'contoso/web-app#101' }))).reason.code).toBe('pr-run-cap');
      reserved(h.ledger.reserve(req({ prKey: 'contoso/web-app#102' })));
    });

    it('waits, with no fixed time, while the concurrency limit is full, and goes ahead once a run ends', () => {
      const h = harness({ concurrency: 1 });
      const first = req();
      reserved(h.ledger.reserve(first));
      const a = waiting(h.ledger.reserve(req()));
      expect(a).toMatchObject({ notBefore: null, reason: { code: 'concurrency', limit: 1, used: 1 } });
      h.ledger.settle(first.runId, usage());
      reserved(h.ledger.reserve(req()));
    });

    it('does not count a released run against any run cap', () => {
      const h = harness({ runsPerDay: 1, runsPerHour: 1, runsPerPrPerDay: 1 });
      const first = req();
      reserved(h.ledger.reserve(first));
      h.ledger.release(first.runId);
      reserved(h.ledger.reserve(req()));
    });

    it('tells the UI every reason when more than one limit is in the way, longest wait first', () => {
      const h = harness({ runsPerDay: 1, runsPerHour: 1 });
      reserved(h.ledger.reserve(req()));
      const a = waiting(h.ledger.reserve(req()));
      expect(a.reason.code).toBe('daily-run-cap');
      expect(a.reasons.map((r) => r.code).sort()).toEqual(['daily-run-cap', 'hourly-run-cap']);
    });

    it('check() answers "would it run?" without reserving anything', () => {
      const h = harness({ runsPerDay: 1 });
      expect(h.ledger.check(req()).kind).toBe('reserve');
      expect(h.ledger.snapshot(req().scope).runsToday).toBe(0);
      reserved(h.ledger.reserve(req()));
      expect(h.ledger.check(req()).kind).toBe('defer');
    });

    it('turns the effective caps into limits for the run, passing the per-run cap on as the budget', () => {
      const base = { maxTurns: 25, wallMs: 600_000, silenceMs: 120_000 };
      const caps = combineCaps({ global: { perRunMicros: 1 * USD, maxTurns: 25 }, repo: { maxTurns: 10, wallMs: 300_000 } });
      expect(runLimits(caps, base, 'api-key')).toEqual({ maxTurns: 10, maxMicros: 1 * USD, wallMs: 300_000, silenceMs: 120_000 });
      expect(runLimits(caps, base, 'subscription')).toEqual({ maxTurns: 10, maxMicros: null, wallMs: 300_000, silenceMs: 120_000 });
      expect(runLimits(combineCaps({ global: {} }), base, 'api-key')).toEqual({ ...base, maxMicros: null });
    });
  });

  describe('subscription mode: no dollars, a daily run cap, a usage-limit pause @AC-F00-9.3', () => {
    const subReq = (over: Partial<RunRequest> = {}): RunRequest => req({ estimate: subEstimate(), ...over });

    it('reserves no dollars, and dollar caps do not bind', () => {
      const h = harness({ dailyMicros: 1, perRunMicros: 1 });
      const a = reserved(h.ledger.reserve(subReq()));
      expect(a.reservedMicros).toBe(0);
      expect(h.ledger.snapshot(subReq().scope)).toMatchObject({ spentTodayMicros: 0, runsToday: 1 });
    });

    it('settles with cost basis none: tokens may be counted, dollars are not', () => {
      const h = harness();
      const r = subReq();
      reserved(h.ledger.reserve(r));
      expect(h.ledger.settle(r.runId, subUsage({ costMicros: null, costBasis: 'none' }))).toEqual({ applied: true, chargedMicros: 0 });
    });

    it('refuses a notional dollar figure on a subscription: the ledger never books it', () => {
      const h = harness();
      const r = subReq();
      reserved(h.ledger.reserve(r));
      expect(h.ledger.settle(r.runId, subUsage({ costMicros: 3 * USD, costBasis: 'engine-estimate' })).chargedMicros).toBe(0);
    });

    it('makes unattended runs past the daily run cap wait for tomorrow, not fail, and says why', () => {
      const h = harness({ runsPerDay: 3 });
      for (let i = 0; i < 3; i++) reserved(h.ledger.reserve(subReq()));
      const a = waiting(h.ledger.reserve(subReq()));
      expect(a.notBefore).toBe(DAY_END);
      expect(a.reason).toMatchObject({ code: 'daily-run-cap', limit: 3, used: 3 });
      expect(a.reason.message).toMatch(/3 of 3/);
      expect(a.reason.message).toMatch(/plan/i);
      expect(a.reason.message).toMatch(/manual/i);
      expect(a.warnings).toContain('shares-plan');
    });

    it('lets a manual run go past the daily run cap (past the cap, runs wait for tomorrow or a manual run)', () => {
      const h = harness({ runsPerDay: 1 });
      reserved(h.ledger.reserve(subReq()));
      const a = reserved(h.ledger.reserve(subReq({ trigger: 'manual' })));
      expect(a.warnings).toContain('shares-plan');
    });

    it('keeps the daily cap for an API key too, manual or not (only a subscription has the manual way past)', () => {
      const h = harness({ runsPerDay: 1 });
      reserved(h.ledger.reserve(req()));
      expect(waiting(h.ledger.reserve(req({ trigger: 'manual' }))).reason.code).toBe('daily-run-cap');
    });

    it('pauses unattended runs on a usage-limit event until it resets, then resumes', () => {
      const h = harness();
      const first = subReq();
      reserved(h.ledger.reserve(first));
      const resetsAt = T0 + 3 * HOUR;
      h.ledger.finish(first.runId, { kind: 'plan-limit', resetsAt, usage: subUsage() });
      const a = waiting(h.ledger.reserve(subReq()));
      expect(a).toMatchObject({ notBefore: resetsAt, reason: { code: 'plan-limit' } });
      expect(a.reason.message).toMatch(/usage limit/i);
      expect(a.reason.message).toMatch(/11:00|resets/i);
      h.clock.now = resetsAt - 1;
      expect(h.ledger.reserve(subReq()).kind).toBe('defer');
      h.clock.now = resetsAt;
      reserved(h.ledger.reserve(subReq()));
    });

    it('notices a usage-limit event carried in the usage of a settled run', () => {
      const h = harness();
      const r = subReq();
      reserved(h.ledger.reserve(r));
      h.ledger.settle(r.runId, subUsage({ planLimitHit: { resetsAt: T0 + HOUR } }));
      expect(waiting(h.ledger.reserve(subReq())).notBefore).toBe(T0 + HOUR);
    });

    it('pauses for a default window when the reset time is unknown, and the latest event wins', () => {
      const h = harness({}, { planLimitUnknownResetMs: 5 * HOUR });
      h.ledger.recordPlanLimit(null);
      expect(waiting(h.ledger.reserve(subReq())).notBefore).toBe(T0 + 5 * HOUR);
      h.ledger.recordPlanLimit(T0 + HOUR);
      expect(waiting(h.ledger.reserve(subReq())).notBefore).toBe(T0 + HOUR);
    });

    it('lets a click through during a pause, with a warning, since the person may know better', () => {
      const h = harness();
      h.ledger.recordPlanLimit(T0 + 3 * HOUR);
      const a = reserved(h.ledger.reserve(subReq({ trigger: 'manual' })));
      expect(a.warnings).toEqual(expect.arrayContaining(['plan-limit-active', 'shares-plan']));
    });

    it('flags "shares your plan" on every subscription admission and on no other billing', () => {
      const h = harness();
      expect(reserved(h.ledger.reserve(subReq())).warnings).toContain('shares-plan');
      for (const billing of ['api-key', 'azure', 'local-compute', 'ci'] as BillingSource[]) {
        const a = h.ledger.check(req({ estimate: estimate(billing === 'api-key' || billing === 'azure' ? 1 * USD : null, { billing }) }));
        expect(a.kind, billing).toBe('reserve');
        expect(a.kind === 'reserve' ? a.warnings : [], billing).not.toContain('shares-plan');
      }
    });

    it('does not let a plan-limit pause stop an API-key run', () => {
      const h = harness();
      h.ledger.recordPlanLimit(T0 + 3 * HOUR);
      reserved(h.ledger.reserve(req()));
    });

    it('applies run-count and time caps to engines with no dollar basis, and never dollar caps', () => {
      const h = harness({ dailyMicros: 1, runsPerDay: 1 });
      const local = req({ estimate: estimate(null, { billing: 'local-compute' }) });
      reserved(h.ledger.reserve(local));
      expect(waiting(h.ledger.reserve(req({ estimate: estimate(null, { billing: 'local-compute' }) }))).reason.code).toBe('daily-run-cap');
    });
  });

  describe('every refusal or wait carries a reason a UI can show @AC-F00-9.3', () => {
    it('has a code, a human sentence and the numbers, for each way a run can be held back', () => {
      const cases: [string, () => Admission][] = [
        ['per-run-cap', () => harness({ perRunMicros: 1 * USD }).ledger.reserve(req({ estimate: estimate(2 * USD) }))],
        ['estimate-over-daily-cap', () => harness({ dailyMicros: 1 * USD }).ledger.reserve(req({ estimate: estimate(2 * USD) }))],
        ['unknown-cost-basis', () => harness().ledger.reserve(req({ estimate: estimate(null) }))],
        ['daily-spend-cap', () => { const h = harness({ dailyMicros: 3 * USD }); h.ledger.reserve(req({ estimate: estimate(2 * USD) })); return h.ledger.reserve(req({ estimate: estimate(2 * USD) })); }],
        ['daily-run-cap', () => { const h = harness({ runsPerDay: 1 }); h.ledger.reserve(req()); return h.ledger.reserve(req()); }],
        ['hourly-run-cap', () => { const h = harness({ runsPerHour: 1 }); h.ledger.reserve(req()); return h.ledger.reserve(req()); }],
        ['pr-run-cap', () => { const h = harness({ runsPerPrPerDay: 1 }); h.ledger.reserve(req()); return h.ledger.reserve(req()); }],
        ['concurrency', () => { const h = harness({ concurrency: 1 }); h.ledger.reserve(req()); return h.ledger.reserve(req()); }],
        ['plan-limit', () => { const h = harness(); h.ledger.recordPlanLimit(T0 + HOUR); return h.ledger.reserve(req({ estimate: subEstimate() })); }],
      ];
      for (const [code, run] of cases) {
        const a = run();
        expect(a.kind, code).not.toBe('reserve');
        if (a.kind === 'reserve') continue;
        expect(a.reason.code).toBe(code);
        expect(a.reason.message.length, code).toBeGreaterThan(20);
        expect(a.reason.message, code).toMatch(/\d/);
        expect(a.reasons).toContainEqual(a.reason);
      }
    });

    it('never leaks a secret or a prompt: a reason is built from numbers and scope names only', () => {
      const h = harness({ dailyMicros: 1 * USD });
      const a = h.ledger.reserve(req({ estimate: estimate(2 * USD), prKey: 'contoso/web-app#101' }));
      expect(JSON.stringify(a)).not.toMatch(/token|secret|password/i);
    });
  });

  describe('where a run stands, so a restarted worker can resume it instead of reserving twice @AC-F00-9.2', () => {
      it('is unknown, then open after a reservation, then settled, released or lost', () => {
        const h = harness();
        const a = req();
        expect(h.ledger.status(a.runId)).toBe('unknown');
        h.ledger.reserve(a);
        expect(h.ledger.status(a.runId)).toBe('open');
        h.ledger.settle(a.runId, usage());
        expect(h.ledger.status(a.runId)).toBe('settled');
        const b = req();
        h.ledger.reserve(b);
        h.ledger.release(b.runId);
        expect(h.ledger.status(b.runId)).toBe('released');
        const c = req();
        h.ledger.reserve(c);
        h.ledger.markLost(c.runId);
        expect(h.ledger.status(c.runId)).toBe('lost');
      });

      it('charges a run once however many times the worker died and settled again', () => {
        const h = harness();
        const a = req({ estimate: estimate(2 * USD) });
        h.ledger.reserve(a); // the first attempt reserved, then the worker was killed
        expect(h.ledger.status(a.runId)).toBe('open'); // the second attempt sees it, and does not reserve again
        h.ledger.settle(a.runId, usage({ costMicros: 1.5 * USD }));
        h.ledger.settle(a.runId, usage({ costMicros: 1.5 * USD })); // a duplicate settle changes nothing
        expect(h.ledger.snapshot(a.scope).spentTodayMicros).toBe(1.5 * USD);
        const rows = h.store.read((tx) => tx.entries()).filter((e) => e.runId === a.runId);
        expect(rows.map((r) => r.kind)).toEqual(['reserve', 'settle']);
      });
    });

  describe('the ledger store port @AC-F00-9.3', () => {
    it('runs a transaction all or nothing, as BEGIN IMMEDIATE will', () => {
      const store = makeStore();
      expect(() =>
        store.atomically((tx) => {
          tx.append({ ownerId: OWNER, at: 1, runId: 'x', kind: 'reserve', micros: 5, scopeKeys: ['global'], prKey: 'p', billing: 'api-key', trigger: 'manual' });
          throw new Error('boom');
        }),
      ).toThrow('boom');
      expect(store.read((tx) => tx.entries())).toEqual([]);
    });

    it('numbers rows in order and keeps them append-only (reads cannot change them)', () => {
      const store = makeStore();
      const row = { ownerId: OWNER, at: 1, runId: 'x', kind: 'reserve' as const, micros: 5, scopeKeys: ['global'], prKey: 'p', billing: 'api-key' as const, trigger: 'manual' as const };
      store.atomically((tx) => { tx.append(row); tx.append({ ...row, runId: 'y' }); });
      const rows = store.read((tx) => tx.entries());
      expect(rows.map((r) => r.seq)).toEqual([1, 2]);
      for (const r of rows) (r as { micros: number }).micros = 999;
      expect(store.read((tx) => tx.entries()).map((r) => r.micros)).toEqual([5, 5]);
    });
  });
});
}
