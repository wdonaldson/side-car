/* eslint-disable @typescript-eslint/no-explicit-any */
import type { RunEvent, Usage } from '@prdash/contracts';
import { createLoggerFactory, memoryDestination } from '@prdash/core';
import { createFixedClock } from '@prdash/mock-shared';
import { describe, expect, it } from 'vitest';
import { createMockEngine } from '../src/index.js';
import { NO_HISTORY, defaultScenarioJson, inputFor, runIt } from './helpers.js';

const WEB = 'contoso/web-app';
const NOW = '2026-03-02T10:00:00Z';

const make = (over: Record<string, unknown> = {}) =>
  createMockEngine({ scenario: defaultScenarioJson(), clock: createFixedClock(NOW), stepMs: 0, ...over } as any);

const usageOf = (o: { usage?: Usage | null }): Usage => {
  if (!o.usage) throw new Error('no usage');
  return o.usage;
};

describe('scripted findings', () => {
  it('returns the script for the pull request named in the prompt, the same every time', async () => {
    const engine = make();
    const a = await runIt(engine, inputFor(WEB, 101));
    const b = await runIt(engine, inputFor(WEB, 101));
    expect(a.outcome.kind).toBe('ok');
    if (a.outcome.kind !== 'ok') return;
    const findings = a.outcome.findings as { path: string; severity: string }[];
    expect(findings.map((f) => f.path)).toEqual(['src/queue/QueueView.tsx', 'src/queue/filters.ts', 'src/billing/invoice-link.ts']);
    expect(findings[0]).toMatchObject({ line: 14, severity: 'warning' });
    expect(JSON.parse(a.outcome.raw)).toEqual(a.outcome.findings);
    expect(b).toEqual(a);
  });

  it('keys by repo as well as number: the same number elsewhere is a different script', async () => {
    const engine = make();
    const a = await runIt(engine, inputFor('contoso/billing-api', 57));
    const b = await runIt(engine, inputFor('contoso/jobs', 12));
    expect(a.outcome.kind).toBe('ok');
    expect(b.outcome.kind).toBe('limit');
  });

  it('knows Azure DevOps pull requests by org/project/repo', async () => {
    const { outcome } = await runIt(make(), inputFor('contoso/Billing Platform/billing-api', 2001));
    expect(outcome.kind).toBe('ok');
    if (outcome.kind === 'ok') expect((outcome.findings as unknown[]).length).toBe(2);
  });

  it('reviews an unscripted pull request, or a prompt with no target, as clean', async () => {
    const engine = make();
    for (const input of [inputFor(WEB, 999), { ...inputFor(WEB, 1), prompt: { text: 'no target here', hash: 'h' } }]) {
      const { outcome } = await runIt(engine, input);
      expect(outcome).toMatchObject({ kind: 'ok', findings: [], raw: '[]' });
    }
  });

  it('emits a turn event per turn, then the scripted tool uses', async () => {
    const { events } = await runIt(make(), inputFor(WEB, 101));
    expect(events.filter((e) => e.t === 'turn').map((e) => (e as any).n)).toEqual([1, 2, 3, 4]);
    expect(events.filter((e) => e.t === 'tool')).toEqual([
      { t: 'tool', name: 'Read', target: 'src/queue/filters.ts' },
      { t: 'tool', name: 'Grep', target: 'SavedFilter' },
      { t: 'tool', name: 'Read', target: 'src/queue/QueueView.tsx' },
    ]);
    expect(events.some((e) => e.t === 'progress')).toBe(true);
  });

  it('takes no real time by default: step delays go through the injected sleep', async () => {
    const slept: number[] = [];
    const engine = createMockEngine({ scenario: defaultScenarioJson(), clock: createFixedClock(NOW), sleep: (ms) => { slept.push(ms); return Promise.resolve(); } });
    await runIt(engine, inputFor(WEB, 101));
    expect(slept).toEqual([250, 250, 250, 250]); // scenario stepMs, once per turn
  });
});

describe('usage and cost', () => {
  it('prices a metered run at list price from the scenario rates', async () => {
    const { outcome } = await runIt(make({ billing: 'api-key' }), inputFor(WEB, 101));
    const u = usageOf(outcome as any);
    // 4 turns x (18000 in, 900 out, 12000 cache read) at 3 and 15 dollars per million, cache read at a tenth of input.
    expect(u.byModel['mock-model']).toMatchObject({ in: 72000, out: 3600, cacheRead: 48000, cacheWrite: 0 });
    const expected = Math.round((72000 * 3_000_000) / 1e6 + (3600 * 15_000_000) / 1e6 + (48000 * 300_000) / 1e6);
    expect(u).toMatchObject({ turns: 4, wallMs: 36000, costMicros: expected, costBasis: 'computed-list-price', billing: 'api-key' });
    expect(u.byModel['mock-model']?.micros).toBe(expected);
  });

  it('counts tokens but reports no dollars on a subscription', async () => {
    const { outcome } = await runIt(make({ billing: 'subscription' }), inputFor(WEB, 101));
    const u = usageOf(outcome as any);
    expect(u).toMatchObject({ turns: 4, costMicros: null, costBasis: 'none', billing: 'subscription' });
    expect(u.byModel['mock-model']).toMatchObject({ in: 72000, out: 3600, micros: null });
  });

  it('describes itself to match the billing variant', () => {
    expect(make({ billing: 'api-key' }).describe().meters).toEqual({ tokens: true, dollars: true, turns: true });
    expect(make({ billing: 'subscription' }).describe().meters).toEqual({ tokens: true, dollars: false, turns: true });
    expect(make().describe()).toMatchObject({ readsWorkspace: false, sandbox: { readOnlyTools: true, ignoresRepoConfig: true, toolNetwork: 'none' } });
  });

  it('probes as installed, on the right billing source, with no model call', async () => {
    expect(await make({ billing: 'subscription' }).probe()).toMatchObject({ installed: true, flagsOk: true, billing: 'subscription' });
    expect(await make({ billing: 'api-key' }).probe()).toMatchObject({ billing: 'api-key' });
  });

  it('estimates from the script: p50 is the scripted cost, p90 is above it', async () => {
    const engine = make({ billing: 'api-key' });
    const run = usageOf((await runIt(engine, inputFor(WEB, 101))).outcome as any);
    const e = await engine.estimate(inputFor(WEB, 101), NO_HISTORY);
    expect(e).toMatchObject({ basis: 'heuristic', sampleSize: 0, billing: 'api-key', turnsP90: 5 });
    expect(e.p50Micros).toBe(run.costMicros);
    expect(e.p90Micros).toBeGreaterThan(e.p50Micros ?? 0);
    expect(e.wallMsP90).toBeGreaterThan(36000);
  });

  it('estimates no dollars on a subscription, and calibrates on the median of history when there is some', async () => {
    const sub = make({ billing: 'subscription' });
    expect(await sub.estimate(inputFor(WEB, 101), NO_HISTORY)).toMatchObject({ p50Micros: null, p90Micros: null, billing: 'subscription' });

    const engine = make({ billing: 'api-key' });
    const u = (c: number): Usage => ({ byModel: {}, turns: 3, wallMs: 20000, apiMs: null, costMicros: c, costBasis: 'computed-list-price', billing: 'api-key' });
    const asked: unknown[] = [];
    const e = await engine.estimate(inputFor(WEB, 101), { recent: (repo, model, limit) => { asked.push([repo, model, limit]); return Promise.resolve([u(100), u(500), u(300)]); } });
    expect(asked).toEqual([[WEB, 'mock-model', 20]]);
    expect(e).toMatchObject({ basis: 'calibrated', sampleSize: 3, p50Micros: 300 });
    expect(e.p90Micros).toBeGreaterThanOrEqual(300);
  });
});

describe('limits are honoured, from the script', () => {
  it('stops at the turn limit', async () => {
    const { outcome, events } = await runIt(make(), inputFor(WEB, 101), { maxTurns: 2 });
    expect(outcome).toMatchObject({ kind: 'limit', which: 'turns' });
    expect(events.filter((e) => e.t === 'turn')).toHaveLength(2);
    expect(usageOf(outcome as any).turns).toBe(2);
  });

  it('stops at the wall-clock limit', async () => {
    const { outcome } = await runIt(make(), inputFor(WEB, 101), { wallMs: 20_000 });
    expect(outcome).toMatchObject({ kind: 'limit', which: 'wall' });
  });

  it('stops at the budget when there is a dollar basis, and never on a subscription', async () => {
    const metered = await runIt(make({ billing: 'api-key' }), inputFor(WEB, 101), { maxMicros: 100_000 });
    expect(metered.outcome).toMatchObject({ kind: 'limit', which: 'budget' });
    const sub = await runIt(make({ billing: 'subscription' }), inputFor(WEB, 101), { maxMicros: 1 });
    expect(sub.outcome.kind).toBe('ok');
  });

  it('stops when a turn is silent for longer than the silence limit', async () => {
    const { outcome } = await runIt(make(), inputFor(WEB, 101), { silenceMs: 5_000 });
    expect(outcome).toMatchObject({ kind: 'limit', which: 'silence' });
  });
});

describe('scripted failures', () => {
  const failing = (repo: string, n: number) => runIt(make(), inputFor(repo, n));

  it('timeout: a wall-clock limit', async () => {
    const { outcome } = await failing('contoso/jobs', 12);
    expect(outcome).toMatchObject({ kind: 'limit', which: 'wall' });
    expect(usageOf(outcome as any).turns).toBe(6);
  });

  it('silence: a silence limit', async () => {
    expect((await failing('contoso/Billing Platform/jobs', 2011)).outcome).toMatchObject({ kind: 'limit', which: 'silence' });
  });

  it('usage limit: a plan-limit outcome with a reset time on the mock clock, and the usage notes the hit', async () => {
    const { outcome, events } = await failing(WEB, 102);
    const resetsAt = Date.parse(NOW) + 10_800_000;
    expect(outcome).toMatchObject({ kind: 'plan-limit', resetsAt });
    expect(usageOf(outcome as any).planLimitHit).toEqual({ resetsAt });
    expect(events.filter((e) => e.t === 'turn')).toHaveLength(2);
  });

  it('usage limit with an unknown reset reports null', async () => {
    const json = defaultScenarioJson();
    json.engine.scripts.find((s: any) => s.number === 102).resetsInMs = null;
    const { outcome } = await runIt(createMockEngine({ scenario: json, clock: createFixedClock(NOW), stepMs: 0 }), inputFor(WEB, 102));
    expect(outcome).toMatchObject({ kind: 'plan-limit', resetsAt: null });
    expect(usageOf(outcome as any).planLimitHit).toEqual({ resetsAt: null });
  });

  it('malformed output: invalid-output whose raw text is not JSON', async () => {
    const { outcome } = await failing('contoso/billing-api', 58);
    expect(outcome.kind).toBe('invalid-output');
    if (outcome.kind === 'invalid-output') {
      expect(() => JSON.parse(outcome.raw)).toThrow();
      expect(outcome.usage.turns).toBe(3);
    }
  });

  it('refusal: invalid-output whose raw text is a refusal, not findings', async () => {
    const { outcome } = await failing('contoso/jobs', 13);
    expect(outcome.kind).toBe('invalid-output');
    if (outcome.kind === 'invalid-output') expect(outcome.raw).toMatch(/can't help|cannot help|unable to/i);
  });

  it('errors, transient or not, with the scripted message', async () => {
    expect((await failing('contoso/Billing Platform/billing-api', 2004)).outcome).toEqual(expect.objectContaining({ kind: 'error', transient: true, message: 'upstream overloaded, retry later' }));
    expect((await failing('contoso/Billing Platform/jobs', 2010)).outcome).toEqual(expect.objectContaining({ kind: 'error', transient: false }));
  });

  it('a failed run still reports coherent usage', async () => {
    for (const [repo, n] of [[WEB, 102], ['contoso/jobs', 12], ['contoso/billing-api', 58]] as const) {
      const u = usageOf((await failing(repo, n)).outcome as any);
      expect(u.costMicros === null).toBe(u.costBasis === 'none');
    }
  });
});

describe('faults injected at run time', () => {
  it('fails the next run for a pull request, then stops (times)', async () => {
    const engine = make();
    engine.faults.add({ kind: 'fail', failure: 'usage-limit', times: 1 });
    expect((await runIt(engine, inputFor(WEB, 101))).outcome.kind).toBe('plan-limit');
    expect((await runIt(engine, inputFor(WEB, 101))).outcome.kind).toBe('ok');
  });

  it('can be limited to one repo, and cleared', async () => {
    const engine = make();
    engine.faults.add({ kind: 'fail', failure: 'timeout', pathPrefix: 'contoso/billing-api' });
    expect((await runIt(engine, inputFor(WEB, 101))).outcome.kind).toBe('ok');
    expect((await runIt(engine, inputFor('contoso/billing-api', 57))).outcome).toMatchObject({ kind: 'limit', which: 'wall' });
    engine.faults.clear();
    expect((await runIt(engine, inputFor('contoso/billing-api', 57))).outcome.kind).toBe('ok');
  });

  it('can make the probe say not installed, and the canary fail', async () => {
    const engine = make();
    engine.faults.add({ kind: 'not-installed' });
    expect(await engine.probe()).toMatchObject({ installed: false, flagsOk: false });
    engine.faults.clear();
    engine.faults.add({ kind: 'canary-fail' });
    const c = await engine.canary('/fixture' as any);
    expect(c.passed).toBe(false);
    expect(c.checks.some((x) => !x.passed)).toBe(true);
    engine.faults.clear();
    expect((await engine.canary('/fixture' as any)).passed).toBe(true);
  });
});

describe('abort and logging', () => {
  it('an abort mid-run is a transient error saying cancelled, with the usage so far, and no event afterwards', async () => {
    const engine = make();
    const abort = new AbortController();
    const events: RunEvent[] = [];
    const out = await engine.run(inputFor(WEB, 101), { maxTurns: 50, maxMicros: null, wallMs: 1e9, silenceMs: 1e9 }, (e) => { events.push(e); if (e.t === 'turn' && e.n === 2) abort.abort(); }, abort.signal);
    expect(out).toMatchObject({ kind: 'error', transient: true, message: 'cancelled' });
    const n = events.length;
    await new Promise((r) => setTimeout(r, 20));
    expect(events.length).toBe(n);
    expect(events.filter((e) => e.t === 'turn')).toHaveLength(2);
  });

  it('logs the run by namespace with ids and outcome only: never the prompt or the credentials', async () => {
    const dest = memoryDestination();
    const engine = make({ logs: createLoggerFactory({ destination: dest, level: 'debug' }) });
    await runIt(engine, inputFor(WEB, 101, 'SECRET-PROMPT-TEXT please review'));
    const entries = dest.entries();
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.every((e) => e['ns'] === 'prdash:agent-runner:mock-engine')).toBe(true);
    expect(entries.map((e) => e['evt'])).toEqual(expect.arrayContaining(['run.start', 'run.done']));
    expect(dest.text()).not.toContain('SECRET-PROMPT-TEXT');
    expect(dest.text()).not.toContain('canary-env-do-not-use-0000');
  });
});
