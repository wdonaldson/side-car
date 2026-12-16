import { readFileSync } from 'node:fs';
import {
  REVIEW_ENGINE_CONTRACT_VERSION,
  type CostEstimate,
  type ReviewEngine,
  type ReviewInput,
  type RunEvent,
  type RunHistory,
  type RunLimits,
  type RunOutcome,
  type Usage,
} from '@prdash/contracts';
import type { LoggerFactory } from '@prdash/core';
import { createFixedClock, type MockClock } from '@prdash/mock-shared';
import { EngineFaultSet } from './faults.js';
import { parseEngineScenario, parseTarget, targetKey, type EngineFailure, type EngineScenario, type Script } from './scenario.js';

/** The mock engine: scripted, deterministic, free. It never calls a model and never reads the prompt beyond its target line. */

const DEFAULT_TURNS = 3;
const DEFAULT_TOKENS = { in: 5000, out: 300, cacheRead: 0 };
const DEFAULT_WALL_MS_PER_TURN = 4000;
const DEFAULT_RESETS_IN_MS = 3 * 60 * 60 * 1000;
const HISTORY_SAMPLES = 20;
const P90_FACTOR = 1.5;
const MALFORMED_RAW = '{"findings": [{"path": "src/Billing/RefundSer';
const REFUSAL_RAW = "I can't help with reviewing this change.";

export interface MockEngineOptions {
  /** The parsed JSON of the shared scenario file. Defaults to mocks/scenarios/default.json, or `PRDASH_MOCK_SCENARIO`. */
  scenario?: unknown;
  /** `api-key` is metered at list price; `subscription` counts tokens and reports no dollars. Default `api-key`. */
  billing?: 'api-key' | 'subscription';
  /** Where a usage-limit reset is measured from. Default: a fixed clock at the scenario's start. */
  clock?: MockClock;
  /** Overrides the scenario's per-turn pause. */
  stepMs?: number;
  /** Replaces the real pause between turns. Must resolve early when the signal aborts. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** Logs run start and finish under `prdash:agent-runner:mock-engine`: ids and outcome only. */
  logs?: LoggerFactory;
}

export interface MockEngine extends ReviewEngine {
  /** Faults injected at run time, over the scripts. */
  readonly faults: EngineFaultSet;
}

const realSleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise<void>((resolve) => {
    if (ms <= 0 || signal.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
  });

/** Reads the default scenario file, or the one `PRDASH_MOCK_SCENARIO` names. */
export function readScenarioFile(path?: string): unknown {
  const file = path ?? process.env['PRDASH_MOCK_SCENARIO'] ?? new URL('../../scenarios/default.json', import.meta.url);
  return JSON.parse(readFileSync(file, 'utf8')) as unknown;
}

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? (s[mid] ?? 0) : Math.round(((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2);
};
const percentile = (xs: readonly number[], p: number): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.max(0, Math.ceil(p * s.length) - 1)] ?? 0;
};

export function createMockEngine(options: MockEngineOptions = {}): MockEngine {
  const scenario: EngineScenario = parseEngineScenario(options.scenario ?? readScenarioFile());
  const billing = options.billing ?? 'api-key';
  const metered = billing === 'api-key';
  const clock = options.clock ?? createFixedClock('2026-03-02T10:00:00Z');
  const stepMs = options.stepMs ?? scenario.stepMs ?? 0;
  const sleep = options.sleep ?? realSleep;
  const log = options.logs?.log('prdash:agent-runner:mock-engine');
  const faults = new EngineFaultSet();
  const scripts = new Map(scenario.scripts.map((s) => [targetKey(s.repo, s.number), s]));
  const model = scenario.model;

  const plan = (script: Script | undefined, failure: EngineFailure | undefined) => {
    const t = script?.tokensPerTurn;
    return {
      turns: script?.turns ?? (failure === undefined ? DEFAULT_TURNS : 1),
      tokens: { in: t?.in ?? DEFAULT_TOKENS.in, out: t?.out ?? DEFAULT_TOKENS.out, cacheRead: t?.cacheRead ?? DEFAULT_TOKENS.cacheRead },
      wallMsPerTurn: script?.wallMsPerTurn ?? DEFAULT_WALL_MS_PER_TURN,
    };
  };
  type Plan = ReturnType<typeof plan>;

  const microsFor = (p: Plan, turns: number): number =>
    Math.round(
      (turns * p.tokens.in * scenario.rates.inMicrosPerMTok) / 1e6 +
        (turns * p.tokens.out * scenario.rates.outMicrosPerMTok) / 1e6 +
        (turns * p.tokens.cacheRead * scenario.rates.inMicrosPerMTok * 0.1) / 1e6,
    );

  const usageAfter = (p: Plan, turns: number, extra: { wallMs?: number; planLimitHit?: { resetsAt: number | null } } = {}): Usage => {
    const micros = metered ? microsFor(p, turns) : null;
    return {
      byModel: { [model]: { in: turns * p.tokens.in, out: turns * p.tokens.out, cacheRead: turns * p.tokens.cacheRead, cacheWrite: 0, micros } },
      turns,
      wallMs: extra.wallMs ?? turns * p.wallMsPerTurn,
      apiMs: null,
      costMicros: micros,
      costBasis: metered ? 'computed-list-price' : 'none',
      billing,
      ...(extra.planLimitHit ? { planLimitHit: extra.planLimitHit } : {}),
    };
  };

  const find = (input: ReviewInput) => {
    const target = parseTarget(input.prompt.text);
    const key = target ? targetKey(target.repo, target.number) : null;
    return { target, key, script: key ? scripts.get(key) : undefined };
  };

  const engine: MockEngine = {
    id: 'mock',
    contract: 'review-engine',
    contractVersion: REVIEW_ENGINE_CONTRACT_VERSION,
    faults,

    describe: () => ({
      displayName: 'Mock engine (scripted, no model calls)',
      meters: { tokens: true, dollars: metered, turns: true },
      sandbox: { readOnlyTools: true, ignoresRepoConfig: true, toolNetwork: 'none' },
      readsWorkspace: false,
    }),

    probe() {
      const missing = faults.take('', (f) => f.kind === 'not-installed').length > 0;
      return Promise.resolve(
        missing
          ? { installed: false, billing, flagsOk: false, detail: 'mock engine: not installed (injected fault)' }
          : { installed: true, version: 'mock', billing, flagsOk: true, detail: 'mock engine: scripted, makes no model calls' },
      );
    },

    estimate(input: ReviewInput, history: RunHistory): Promise<CostEstimate> {
      const { target, script } = find(input);
      const failure = script?.failure;
      const p = plan(script, failure);
      const heuristic = (): CostEstimate => ({
        p50Micros: metered ? microsFor(p, p.turns) : null,
        p90Micros: metered ? Math.ceil(microsFor(p, p.turns) * P90_FACTOR) : null,
        turnsP90: p.turns + 1,
        wallMsP90: Math.ceil(p.turns * p.wallMsPerTurn * P90_FACTOR),
        basis: 'heuristic',
        sampleSize: 0,
        billing,
      });
      if (!target) return Promise.resolve(heuristic());
      return history.recent(`${target.repo}`, model, HISTORY_SAMPLES).then((past) => {
        if (past.length === 0) return heuristic();
        const costs = past.flatMap((u) => (u.costMicros === null ? [] : [u.costMicros]));
        const base = heuristic();
        const walls = past.map((u) => u.wallMs);
        return {
          ...base,
          p50Micros: metered && costs.length > 0 ? median(costs) : metered ? base.p50Micros : null,
          p90Micros: metered && costs.length > 0 ? percentile(costs, 0.9) : metered ? base.p90Micros : null,
          turnsP90: Math.max(1, ...past.map((u) => u.turns)),
          wallMsP90: Math.max(1, percentile(walls, 0.9)),
          basis: 'calibrated',
          sampleSize: past.length,
        };
      });
    },

    async run(input: ReviewInput, limits: RunLimits, emit: (e: RunEvent) => void, signal: AbortSignal): Promise<RunOutcome> {
      const { key, script } = find(input);
      const injected = faults.take(key ?? '', (f) => f.kind === 'fail').find((f) => f.kind === 'fail');
      const failure: EngineFailure | undefined = injected?.kind === 'fail' ? injected.failure : script?.failure;
      const p = plan(script, failure);
      const findings = script?.findings ?? [];
      // Nothing is emitted once the run has settled or the caller has aborted.
      const send = (e: RunEvent): void => { if (!signal.aborted) emit(e); };
      const cancelled = (turns: number): RunOutcome => ({ kind: 'error', transient: true, message: 'cancelled', usage: usageAfter(p, turns) });
      const done = (outcome: RunOutcome): RunOutcome => {
        log?.info('run.done', { jobId: input.jobId, target: key, outcome: outcome.kind, ...(outcome.kind === 'limit' ? { which: outcome.which } : {}) });
        return outcome;
      };
      log?.info('run.start', { jobId: input.jobId, target: key, scripted: script !== undefined, billing });

      if (signal.aborted) return done(cancelled(0));

      for (let turn = 1; turn <= p.turns; turn++) {
        if (turn > limits.maxTurns) return done({ kind: 'limit', which: 'turns', usage: usageAfter(p, turn - 1) });
        await sleep(stepMs, signal);
        if (signal.aborted) return done(cancelled(turn - 1));
        if (p.wallMsPerTurn > limits.silenceMs) {
          return done({ kind: 'limit', which: 'silence', usage: usageAfter(p, turn - 1, { wallMs: (turn - 1) * p.wallMsPerTurn + limits.silenceMs }) });
        }
        if (turn * p.wallMsPerTurn > limits.wallMs) {
          return done({ kind: 'limit', which: 'wall', usage: usageAfter(p, turn - 1, { wallMs: limits.wallMs }) });
        }
        if (metered && limits.maxMicros !== null && microsFor(p, turn) > limits.maxMicros) {
          return done({ kind: 'limit', which: 'budget', usage: usageAfter(p, turn) });
        }
        send({ t: 'turn', n: turn });
        (script?.tools ?? []).forEach((tool, i) => {
          if (i % p.turns === turn - 1) send({ t: 'tool', name: tool.name, ...(tool.target !== undefined ? { target: tool.target } : {}) });
        });
        (script?.denied ?? []).forEach((d, i) => {
          if (i % p.turns === turn - 1) send({ t: 'denied', tool: d.tool, input: d.input });
        });
        send({ t: 'progress', usage: { turns: turn, wallMs: turn * p.wallMsPerTurn, ...(metered ? { costMicros: microsFor(p, turn) } : {}) } });
      }
      if (signal.aborted) return done(cancelled(p.turns));

      const usage = usageAfter(p, p.turns);
      switch (failure) {
        case undefined:
          return done({ kind: 'ok', findings, usage, raw: JSON.stringify(findings) });
        case 'timeout':
          return done({ kind: 'limit', which: 'wall', usage: { ...usage, wallMs: Math.max(usage.wallMs, limits.wallMs) } });
        case 'silence':
          return done({ kind: 'limit', which: 'silence', usage: { ...usage, wallMs: usage.wallMs + limits.silenceMs } });
        case 'usage-limit': {
          const after = script?.resetsInMs === undefined ? (scenario.usageLimitResetsInMs ?? DEFAULT_RESETS_IN_MS) : script.resetsInMs;
          const resetsAt = after === null ? null : clock.now() + after;
          return done({ kind: 'plan-limit', resetsAt, usage: { ...usage, planLimitHit: { resetsAt } } });
        }
        case 'malformed':
          return done({ kind: 'invalid-output', usage, raw: MALFORMED_RAW });
        case 'refusal':
          return done({ kind: 'invalid-output', usage, raw: script?.message ?? REFUSAL_RAW });
        case 'error':
          return done({ kind: 'error', transient: false, message: script?.message ?? 'mock engine: scripted error', usage });
        case 'transient-error':
          return done({ kind: 'error', transient: true, message: script?.message ?? 'mock engine: scripted transient error', usage });
      }
    },

    canary() {
      const failed = faults.take('', (f) => f.kind === 'canary-fail').length > 0;
      return Promise.resolve({
        passed: !failed,
        checks: [
          { name: 'mock', passed: !failed, detail: failed ? 'mock engine: canary failed (injected fault)' : 'mock engine: nothing to escape, it makes no model calls' },
        ],
      });
    },
  };
  return engine;
}
