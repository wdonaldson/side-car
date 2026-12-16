/**
 * The agent cost ledger, as pure logic (ADR-0015; owner decisions 8 and 10; AC-F00-9.3): P50 and P90
 * estimates from history, reservation at P90 under every cap on the scope path, settlement in micro-USD, release
 * on cancel, caps that combine by minimum, and the subscription rules (no dollars, a daily run cap, a pause on a
 * usage-limit event). No I/O: persistence goes through the `LedgerStore` port and time comes in as functions.
 *
 * Money is integer micro-USD. A subscription run has no dollar basis, so it reserves and settles 0.
 */
import type { BillingSource, CostEstimate, RunLimits, RunOutcome, Usage } from '@prdash/contracts';
import type { LedgerEntry, LedgerStore, LedgerTx, Trigger } from './ledger-port.js';

// ---- caps -------------------------------------------------------------------------------------

export type ScopeName = 'global' | 'source' | 'project' | 'repo' | 'config-file';

/** One scope's caps. A missing or null value is "no cap at this scope". */
export interface CapSet {
  /** Dollars per day, in micro-USD. Binds only runs with a dollar basis. */
  dailyMicros?: number | null;
  /** Dollars per run (also passed to the engine as its budget). */
  perRunMicros?: number | null;
  runsPerDay?: number | null;
  runsPerHour?: number | null;
  runsPerPrPerDay?: number | null;
  concurrency?: number | null;
  maxTurns?: number | null;
  wallMs?: number | null;
}
export type CapKey = keyof CapSet;
export const CAP_KEYS: readonly CapKey[] = ['dailyMicros', 'perRunMicros', 'runsPerDay', 'runsPerHour', 'runsPerPrPerDay', 'concurrency', 'maxTurns', 'wallMs'];

/** The caps that apply to one run's scope path, as the settings resolver returns them. */
export interface PathCaps {
  global: CapSet;
  source?: CapSet;
  project?: CapSet;
  repo?: CapSet;
}

declare const ceilingBrand: unique symbol;
/** The hard ceiling. It comes only from the config file (decision 10): no settings scope can build one. */
export type HardCeiling = CapSet & { readonly [ceilingBrand]: 'config-file' };

function validate(caps: CapSet, where: string): void {
  for (const key of CAP_KEYS) {
    const v = caps[key];
    if (v === undefined || v === null) continue;
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) throw new RangeError(`${where}: ${key} must be a non-negative whole number, not ${String(v)}.`);
  }
}

/** Wraps the caps read from the config file as the hard ceiling. */
export function hardCeilingFromConfig(caps: CapSet): HardCeiling {
  validate(caps, 'hard ceiling');
  const clean: CapSet = {};
  for (const key of CAP_KEYS) if (caps[key] !== undefined) clean[key] = caps[key];
  return clean as HardCeiling;
}

export interface EffectiveCap {
  /** The lowest value on the path; null means no cap anywhere. */
  value: number | null;
  /** The scope that set it (the broadest one on a tie); null when there is no cap. */
  scope: ScopeName | null;
  /** Values set at a scope that were higher than the effective one, and so changed nothing (a raise is never honoured). */
  ignored: { scope: ScopeName; value: number }[];
}
export type EffectiveCaps = Record<CapKey, EffectiveCap>;

const SCOPE_ORDER: readonly Exclude<ScopeName, 'config-file'>[] = ['global', 'source', 'project', 'repo'];

/** Caps combine by minimum along the scope path: a lower scope can tighten a cap, never raise it. */
export function combineCaps(path: PathCaps, ceiling?: HardCeiling | null): EffectiveCaps {
  const layers: { scope: ScopeName; caps: CapSet }[] = [];
  for (const scope of SCOPE_ORDER) {
    const caps = path[scope];
    if (caps === undefined) continue;
    validate(caps, scope);
    layers.push({ scope, caps });
  }
  if (ceiling) layers.push({ scope: 'config-file', caps: ceiling });

  const out = {} as EffectiveCaps;
  for (const key of CAP_KEYS) {
    const set = layers.flatMap(({ scope, caps }) => (caps[key] === undefined || caps[key] === null ? [] : [{ scope, value: caps[key] }]));
    const min = set.reduce<{ scope: ScopeName; value: number } | null>((m, c) => (m === null || c.value < m.value ? c : m), null);
    // A value is an ignored raise when it is higher than what the broader scopes already allow (the hard ceiling is broadest).
    const broadestFirst = [...set.filter((c) => c.scope === 'config-file'), ...set.filter((c) => c.scope !== 'config-file')];
    let allowed = Number.POSITIVE_INFINITY;
    const ignored: { scope: ScopeName; value: number }[] = [];
    for (const c of broadestFirst) {
      if (c.value > allowed) ignored.push({ scope: c.scope, value: c.value });
      allowed = Math.min(allowed, c.value);
    }
    out[key] = { value: min?.value ?? null, scope: min?.scope ?? null, ignored };
  }
  return out;
}

export interface CapChange { key: CapKey; before: number | null; after: number | null; scope: ScopeName | null }

/** What saving a cap at one scope would change, so the UI can show the cost delta before it is saved. */
export function previewOverride(
  path: PathCaps,
  ceiling: HardCeiling | null,
  scope: Exclude<ScopeName, 'global' | 'config-file'>,
  caps: CapSet,
): { effective: EffectiveCaps; changes: CapChange[] } {
  const before = combineCaps(path, ceiling);
  const effective = combineCaps({ ...path, [scope]: caps }, ceiling);
  const changes = CAP_KEYS.flatMap((key) =>
    before[key].value === effective[key].value ? [] : [{ key, before: before[key].value, after: effective[key].value, scope: effective[key].scope }],
  );
  return { effective, changes };
}

/** The limits to hand an engine for one run: caps become `RunLimits`, the per-run dollar cap its budget. */
export function runLimits(effective: EffectiveCaps, base: { maxTurns: number; wallMs: number; silenceMs: number }, billing: BillingSource): RunLimits {
  const dollarBilled = billing === 'api-key' || billing === 'azure';
  const lower = (cap: number | null, fallback: number): number => (cap === null ? fallback : Math.min(cap, fallback));
  return {
    maxTurns: lower(effective.maxTurns.value, base.maxTurns),
    maxMicros: dollarBilled ? effective.perRunMicros.value : null,
    wallMs: lower(effective.wallMs.value, base.wallMs),
    silenceMs: base.silenceMs,
  };
}

// ---- estimates --------------------------------------------------------------------------------

/** Runs needed before the history is trusted for a repo, engine and model (ADR-0015, "calibrated"). */
export const CALIBRATION_RUNS = 10;
/** With fewer runs than this, the P90 is widened so it stays above the P50. */
const THIN_SAMPLE = 10;
const THIN_SAMPLE_P90_FACTOR = 1.5;

export interface Heuristic { p50Micros: number | null; p90Micros: number | null; turnsP90: number; wallMsP90: number }

const sortedNumbers = (xs: readonly number[]): number[] => [...xs].sort((a, b) => a - b);
function median(xs: readonly number[]): number {
  const s = sortedNumbers(xs);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? (s[mid] ?? 0) : Math.round(((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2);
}
const nearestRank = (xs: readonly number[], p: number): number => sortedNumbers(xs)[Math.max(0, Math.ceil(p * xs.length) - 1)] ?? 0;

/**
 * An estimate before a run: a range, never a point. Earlier runs on the same PR first ("neighbours"), then 10 or
 * more runs for the repo and model ("calibrated"), else the engine's heuristic. Runs billed another way are ignored.
 */
export function estimateRun(input: {
  billing: BillingSource;
  heuristic: Heuristic;
  samePr: readonly Usage[];
  sameRepoModel: readonly Usage[];
}): CostEstimate {
  const { billing } = input;
  const mine = (xs: readonly Usage[]): Usage[] => xs.filter((u) => u.billing === billing);
  const samePr = mine(input.samePr);
  const repo = mine(input.sameRepoModel);

  const from = (samples: Usage[], basis: 'neighbours' | 'calibrated'): CostEstimate => {
    const costs = samples.map((u) => u.costMicros);
    const dollars = billing !== 'subscription' && costs.every((c): c is number => c !== null);
    const nums = costs.filter((c): c is number => c !== null);
    const p50 = dollars ? median(nums) : null;
    const rank = dollars ? nearestRank(nums, 0.9) : null;
    const p90 = p50 === null || rank === null ? null : samples.length < THIN_SAMPLE ? Math.max(rank, Math.ceil(p50 * THIN_SAMPLE_P90_FACTOR)) : rank;
    return {
      p50Micros: p50,
      p90Micros: p90,
      turnsP90: Math.max(1, nearestRank(samples.map((u) => u.turns), 0.9)),
      wallMsP90: Math.max(1, nearestRank(samples.map((u) => u.wallMs), 0.9)),
      basis,
      sampleSize: samples.length,
      billing,
    };
  };

  if (samePr.length >= 1) return from(samePr, 'neighbours');
  if (repo.length >= CALIBRATION_RUNS) return from(repo, 'calibrated');
  const h = input.heuristic;
  const noDollars = billing === 'subscription';
  return { ...h, p50Micros: noDollars ? null : h.p50Micros, p90Micros: noDollars ? null : h.p90Micros, basis: 'heuristic', sampleSize: 0, billing };
}

// ---- admission and the ledger -----------------------------------------------------------------

export interface ScopePath {
  source: string;
  project?: string;
  repo: string;
}

export interface CostPolicy {
  /** The caps that apply to a run on this path (the settings resolver, one level above this module). */
  capsFor(scope: ScopePath): PathCaps;
  /** From the config file only. */
  ceiling?: HardCeiling | null;
  /** How long to pause on a usage-limit event that did not say when the plan resets. Default 5 hours (the plan window). */
  planLimitUnknownResetMs?: number;
}

export interface RunRequest {
  runId: string;
  /** `org/repo#number`. */
  prKey: string;
  scope: ScopePath;
  estimate: CostEstimate;
  /** `manual` is a click: it goes past a subscription's daily run cap and a plan-limit pause. */
  trigger: Trigger;
}

export type ReasonCode =
  | 'per-run-cap'
  | 'estimate-over-daily-cap'
  | 'unknown-cost-basis'
  | 'plan-limit'
  | 'concurrency'
  | 'daily-run-cap'
  | 'hourly-run-cap'
  | 'pr-run-cap'
  | 'daily-spend-cap';

/** Why a run was held back: a code for tests, a sentence for the UI, and the numbers behind it. */
export interface Reason {
  code: ReasonCode;
  message: string;
  scope?: ScopeName;
  limit?: number;
  used?: number;
  needed?: number;
}

export type Warning = 'shares-plan' | 'unknown-cost' | 'plan-limit-active';

export type Admission =
  | { kind: 'reserve'; reservedMicros: number; warnings: Warning[]; effective: EffectiveCaps }
  /** A limit is in the way for now. `notBefore` is epoch ms, or null until another run finishes. */
  | { kind: 'defer'; notBefore: number | null; reason: Reason; reasons: Reason[]; warnings: Warning[] }
  /** Final for this estimate: waiting will not help. */
  | { kind: 'skip'; reason: Reason; reasons: Reason[]; warnings: Warning[] };

export interface DayWindow { start: number; end: number }

export interface Snapshot {
  spentTodayMicros: number;
  runsToday: number;
  runsLastHour: number;
  openRuns: number;
  /** Unattended subscription runs are paused until this time (epoch ms), or not. */
  planLimitUntil: number | null;
}

export type SettleResult = { applied: boolean; chargedMicros: number };

export interface CostLedger {
  /** Decides, and when the run may go ahead holds its P90, in one atomic step. */
  reserve(req: RunRequest): Admission;
  /** The same decision without holding anything ("would it run?"). */
  check(req: RunRequest): Admission;
  /** Records the actual cost and releases the difference. A run is charged once: later calls change nothing. */
  settle(runId: string, usage: Usage): SettleResult;
  /** The run was cancelled or never started: the whole reservation goes back. */
  release(runId: string): void;
  /** The result was lost: the reservation stays as the charge, and the run stops counting as in progress. */
  markLost(runId: string): void;
  /** Settles a run from its outcome: usage is charged, no usage releases, a usage-limit event pauses unattended runs. */
  finish(runId: string, outcome: RunOutcome): void;
  /** A subscription usage-limit event (`resetsAt` epoch ms, or null if unknown). The latest event wins. */
  recordPlanLimit(resetsAt: number | null): void;
  /** Where a run stands: `open` (reserved, not finished: a worker that died mid-run left it so), closed, or never reserved. */
  status(runId: string): RunStatus;
  snapshot(scope: ScopePath): Snapshot;
}

export type RunStatus = 'open' | 'settled' | 'released' | 'lost' | 'unknown';

export interface CostLedgerDeps {
  store: LedgerStore;
  /** The `Principal.id` every row is written under (G17: the ledger is user-owned). */
  ownerId: string;
  policy: () => CostPolicy;
  now: () => number;
  /** The start and end of the user's current day (time zone and DST are the caller's business). */
  day: (now: number) => DayWindow;
}

const HOUR_MS = 3_600_000;
const DEFAULT_PLAN_LIMIT_UNKNOWN_MS = 5 * HOUR_MS;

export const scopeKeys = (s: ScopePath): string[] => [
  'global',
  `source:${s.source}`,
  ...(s.project === undefined ? [] : [`project:${s.source}/${s.project}`]),
  `repo:${s.repo}`,
];

const usd = (micros: number): string => `$${(micros / 1_000_000).toFixed(2)}`;
const label = (scope: ScopeName): string =>
  ({ global: 'all sources', source: 'this source', project: 'this project', repo: 'this repo', 'config-file': 'the hard ceiling in the config file' })[scope];
const inText = (ms: number): string => {
  const mins = Math.max(1, Math.round(ms / 60_000));
  return mins < 90 ? `${mins} min` : `${Math.round(mins / 6) / 10} h`;
};

interface RunState {
  reserve: LedgerEntry;
  closed: 'settled' | 'released' | 'lost' | null;
  chargeMicros: number;
}

function runStates(entries: readonly LedgerEntry[]): Map<string, RunState> {
  const runs = new Map<string, RunState>();
  for (const e of entries) {
    if (e.kind === 'reserve') runs.set(e.runId, { reserve: e, closed: null, chargeMicros: e.micros });
    const r = runs.get(e.runId);
    if (r === undefined || r.closed !== null) continue;
    if (e.kind === 'settle') Object.assign(r, { closed: 'settled', chargeMicros: e.micros });
    else if (e.kind === 'release') Object.assign(r, { closed: 'released', chargeMicros: 0 });
    else if (e.kind === 'adjust' && e.note === 'lost') Object.assign(r, { closed: 'lost', chargeMicros: e.micros });
  }
  return runs;
}

const planLimitUntil = (entries: readonly LedgerEntry[], now: number, unknownMs: number): number | null => {
  const last = entries.filter((e) => e.kind === 'adjust' && e.note === 'plan-limit').at(-1);
  if (last === undefined) return null;
  const until = last.resetsAt ?? last.at + unknownMs;
  return until > now ? until : null;
};

export function createCostLedger(deps: CostLedgerDeps): CostLedger {
  const { store } = deps;

  function decide(req: RunRequest, entries: readonly LedgerEntry[]): Admission {
    const policy = deps.policy();
    const now = deps.now();
    const day = deps.day(now);
    const path = policy.capsFor(req.scope);
    const effective = combineCaps(path, policy.ceiling);
    const keys = scopeKeys(req.scope);
    const subscription = req.estimate.billing === 'subscription';
    const p90 = req.estimate.p90Micros;
    const dollars = !subscription && p90 !== null;
    const dollarBilled = req.estimate.billing === 'api-key' || req.estimate.billing === 'azure';
    const warnings: Warning[] = subscription ? ['shares-plan'] : [];
    const exemptFromRunCaps = subscription && req.trigger === 'manual';

    // Every scope that has a say, with the key its spend and counts are measured under. The hard ceiling is measured globally.
    const sources: { scope: ScopeName; key: string; caps: CapSet }[] = [];
    SCOPE_ORDER.forEach((scope, i) => {
      const caps = path[scope];
      const key = keys[scope === 'repo' ? keys.length - 1 : i];
      if (caps !== undefined && key !== undefined) sources.push({ scope, key, caps });
    });
    if (policy.ceiling) sources.push({ scope: 'config-file', key: 'global', caps: policy.ceiling });

    const runs = [...runStates(entries).values()].filter((r) => r.closed !== 'released');
    const inScope = (r: RunState, key: string): boolean => r.reserve.scopeKeys.includes(key);
    const today = (r: RunState): boolean => r.reserve.at >= day.start && r.reserve.at < day.end;
    const lastHour = (r: RunState): boolean => r.reserve.at > now - HOUR_MS;
    const open = (key: string): number => runs.filter((r) => r.closed === null && inScope(r, key)).length;

    const skips: Reason[] = [];
    const waits: { reason: Reason; notBefore: number | null }[] = [];

    // -- final refusals
    if (dollars) {
      const perRun = effective.perRunMicros;
      if (perRun.value !== null && p90 > perRun.value) {
        skips.push({ code: 'per-run-cap', scope: perRun.scope ?? 'global', limit: perRun.value, needed: p90, message: `Skipped: this run is estimated at ${usd(p90)} (P90), over the per-run cap of ${usd(perRun.value)} set for ${label(perRun.scope ?? 'global')}.` });
      }
      const daily = effective.dailyMicros;
      if (daily.value !== null && p90 > daily.value) {
        skips.push({ code: 'estimate-over-daily-cap', scope: daily.scope ?? 'global', limit: daily.value, needed: p90, message: `Skipped: this run is estimated at ${usd(p90)} (P90), more than the whole daily cap of ${usd(daily.value)} for ${label(daily.scope ?? 'global')}, so waiting will not help.` });
      }
    }
    if (dollarBilled && p90 === null) {
      if (req.trigger === 'unattended') {
        skips.push({ code: 'unknown-cost-basis', message: 'Skipped: there is no P90 cost estimate for this API-billed engine, so the spend caps cannot be checked and it will not run unattended. Run it manually to go ahead.' });
      } else warnings.push('unknown-cost');
    }
    if (skips.length > 0) return { kind: 'skip', reason: skips[0] as Reason, reasons: skips, warnings };

    // -- waits
    const pause = subscription ? planLimitUntil(entries, now, policy.planLimitUnknownResetMs ?? DEFAULT_PLAN_LIMIT_UNKNOWN_MS) : null;
    if (pause !== null) {
      if (req.trigger === 'unattended') {
        waits.push({ notBefore: pause, reason: { code: 'plan-limit', message: `Your Claude plan's usage limit was reached, so unattended reviews are paused until it resets, in about ${inText(pause - now)}.` } });
      } else warnings.push('plan-limit-active');
    }

    for (const { scope, key, caps } of sources) {
      const here = runs.filter((r) => inScope(r, key));
      const ofToday = here.filter(today);

      if (caps.concurrency !== undefined && caps.concurrency !== null) {
        const used = open(key);
        if (used >= caps.concurrency) {
          waits.push({ notBefore: null, reason: { code: 'concurrency', scope, limit: caps.concurrency, used, message: `Concurrency limit reached for ${label(scope)}: ${used} of ${caps.concurrency} runs in progress. This run starts when one finishes.` } });
        }
      }
      if (!exemptFromRunCaps) {
        if (caps.runsPerDay !== undefined && caps.runsPerDay !== null && ofToday.length >= caps.runsPerDay) {
          const used = ofToday.length;
          const message = subscription
            ? `Daily run cap on your Claude plan reached: ${used} of ${caps.runsPerDay} unattended runs today, kept low so your own Claude Code use has room. It waits until tomorrow; run it manually to go ahead now.`
            : `Daily run cap reached for ${label(scope)}: ${used} of ${caps.runsPerDay} runs today. It waits until tomorrow.`;
          waits.push({ notBefore: day.end, reason: { code: 'daily-run-cap', scope, limit: caps.runsPerDay, used, message } });
        }
        if (caps.runsPerHour !== undefined && caps.runsPerHour !== null) {
          const recent = here.filter(lastHour).map((r) => r.reserve.at).sort((a, b) => a - b);
          if (recent.length >= caps.runsPerHour) {
            const frees = (recent[recent.length - caps.runsPerHour] ?? now) + HOUR_MS;
            waits.push({ notBefore: frees, reason: { code: 'hourly-run-cap', scope, limit: caps.runsPerHour, used: recent.length, message: `Hourly run cap reached for ${label(scope)}: ${recent.length} of ${caps.runsPerHour} runs in the last hour. A slot frees in about ${inText(frees - now)}.` } });
          }
        }
        if (caps.runsPerPrPerDay !== undefined && caps.runsPerPrPerDay !== null) {
          const used = ofToday.filter((r) => r.reserve.prKey === req.prKey).length;
          if (used >= caps.runsPerPrPerDay) {
            waits.push({ notBefore: day.end, reason: { code: 'pr-run-cap', scope, limit: caps.runsPerPrPerDay, used, message: `This PR has already had ${used} of ${caps.runsPerPrPerDay} runs allowed today (${label(scope)}). It waits until tomorrow.` } });
          }
        }
      }
      if (dollars && caps.dailyMicros !== undefined && caps.dailyMicros !== null) {
        const used = ofToday.reduce((sum, r) => sum + r.chargeMicros, 0);
        if (used + p90 > caps.dailyMicros) {
          waits.push({ notBefore: day.end, reason: { code: 'daily-spend-cap', scope, limit: caps.dailyMicros, used, needed: p90, message: `Daily spend cap reached for ${label(scope)}: ${usd(used)} of ${usd(caps.dailyMicros)} already committed today, and this run needs ${usd(p90)} (its P90 estimate). It waits until tomorrow.` } });
        }
      }
    }

    if (waits.length > 0) {
      // The longest wait is the one to show; a wait with no fixed time (a run must finish first) comes last.
      const ordered = [...waits].sort((a, b) => (b.notBefore ?? -1) - (a.notBefore ?? -1));
      const first = ordered[0] as (typeof ordered)[number];
      return { kind: 'defer', notBefore: first.notBefore, reason: first.reason, reasons: ordered.map((w) => w.reason), warnings };
    }
    return { kind: 'reserve', reservedMicros: dollars ? p90 : 0, warnings, effective };
  }

  const stateOf = (tx: Pick<LedgerTx, 'entries'>, runId: string): { entries: readonly LedgerEntry[]; run: RunState | undefined } => {
    const entries = tx.entries();
    return { entries, run: runStates(entries).get(runId) };
  };

  function close(runId: string, close: (run: RunState, now: number) => { kind: 'settle' | 'release'; micros: number }): SettleResult {
    return store.atomically((tx) => {
      const { run } = stateOf(tx, runId);
      if (run === undefined) throw new Error(`Unknown run "${runId}": it was never reserved.`);
      if (run.closed !== null) return { applied: false, chargedMicros: run.chargeMicros };
      const now = deps.now();
      const { kind, micros } = close(run, now);
      tx.append({ ownerId: deps.ownerId, at: now, runId, kind, micros, scopeKeys: run.reserve.scopeKeys, prKey: run.reserve.prKey, billing: run.reserve.billing, trigger: run.reserve.trigger });
      return { applied: true, chargedMicros: micros };
    });
  }

  const ledger: CostLedger = {
    reserve(req) {
      return store.atomically((tx) => {
        const entries = tx.entries();
        if (runStates(entries).has(req.runId)) throw new Error(`Run "${req.runId}" already has a reservation.`);
        const admission = decide(req, entries);
        if (admission.kind === 'reserve') {
          tx.append({ ownerId: deps.ownerId, at: deps.now(), runId: req.runId, kind: 'reserve', micros: admission.reservedMicros, scopeKeys: scopeKeys(req.scope), prKey: req.prKey, billing: req.estimate.billing, trigger: req.trigger });
        }
        return admission;
      });
    },

    check: (req) => store.read((tx) => decide(req, tx.entries())),

    settle(runId, usage) {
      const result = close(runId, (run) => {
        const dollarBilled = run.reserve.billing !== 'subscription';
        const actual = dollarBilled && usage.costMicros !== null ? usage.costMicros : 0;
        if (!Number.isSafeInteger(actual) || actual < 0) throw new RangeError(`Usage cost must be a non-negative whole number of micro-USD, not ${String(actual)}.`);
        return { kind: 'settle', micros: actual };
      });
      if (usage.planLimitHit) ledger.recordPlanLimit(usage.planLimitHit.resetsAt);
      return result;
    },

    release: (runId) => void close(runId, () => ({ kind: 'release', micros: 0 })),

    markLost(runId) {
      store.atomically((tx) => {
        const { run } = stateOf(tx, runId);
        if (run === undefined) throw new Error(`Unknown run "${runId}": it was never reserved.`);
        if (run.closed !== null) return;
        tx.append({ ownerId: deps.ownerId, at: deps.now(), runId, kind: 'adjust', note: 'lost', micros: run.reserve.micros, scopeKeys: run.reserve.scopeKeys, prKey: run.reserve.prKey, billing: run.reserve.billing, trigger: run.reserve.trigger });
      });
    },

    finish(runId, outcome) {
      const { usage } = outcome;
      if (usage === null) ledger.release(runId);
      else ledger.settle(runId, usage);
      if (outcome.kind === 'plan-limit') ledger.recordPlanLimit(outcome.resetsAt);
    },

    recordPlanLimit(resetsAt) {
      store.atomically((tx) => {
        tx.append({ ownerId: deps.ownerId, at: deps.now(), runId: '', kind: 'adjust', note: 'plan-limit', micros: 0, resetsAt, scopeKeys: ['global'], prKey: '', billing: 'subscription', trigger: 'unattended' });
      });
    },

    status: (runId) =>
      store.read((tx) => {
        const run = runStates(tx.entries()).get(runId);
        return run === undefined ? 'unknown' : (run.closed ?? 'open');
      }),

    snapshot(scope) {
      return store.read((tx) => {
        const entries = tx.entries();
        const now = deps.now();
        const day = deps.day(now);
        const key = `repo:${scope.repo}`;
        const runs = [...runStates(entries).values()].filter((r) => r.closed !== 'released' && r.reserve.scopeKeys.includes(key));
        const ofToday = runs.filter((r) => r.reserve.at >= day.start && r.reserve.at < day.end);
        return {
          spentTodayMicros: ofToday.reduce((sum, r) => sum + r.chargeMicros, 0),
          runsToday: ofToday.length,
          runsLastHour: runs.filter((r) => r.reserve.at > now - HOUR_MS).length,
          openRuns: runs.filter((r) => r.closed === null).length,
          planLimitUntil: planLimitUntil(entries, now, deps.policy().planLimitUnknownResetMs ?? DEFAULT_PLAN_LIMIT_UNKNOWN_MS),
        };
      });
    },
  };
  return ledger;
}
