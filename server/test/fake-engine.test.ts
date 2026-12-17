import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type CostEstimate, type Principal, type ReviewEngine, type Ulid } from '@prdash/contracts';
import { criterionProblems } from '@prdash/contracts/kits/extension-shapes';
import { reviewEngineContract } from '@prdash/contracts/kits/review-engine';
import { createRegistry } from '@prdash/core';
import { describe, expect, it } from 'vitest';
import { createRegistrations } from '../src/registrations.js';
import { createCostLedger, createReviewRunHandler, type ReviewRunPayload } from '../src/sections/agent-runner/index.js';
import { createJobQueue, createSqliteJobStore, createSqliteLedgerStore, createUlids, dispatchLease, openMemoryStorage } from '../src/sections/storage/index.js';
import { FAKE_ENGINE_ID, FAKE_MODEL, MICROS_PER_TURN, TURNS, fakeEngineUnderTest } from './fakes/fake-engine/fake-engine.js';
import { registerFakeEngine } from './fakes/fake-engine/registration.js';

// @AC-F00-2.3: a sample review engine and a sample urgency criterion. The engine is registered from a test registration,
// held to the same contract kit as the Claude engine will be, and run through the worker's own review path (the lease, the
// cost ledger, the job record) exactly as the mock engine is. The sample criterion is a pack in fixtures/packs/sample.json
// that satisfies the rules every criterion in every pack must meet. Evaluating packs is the criteria engine's job (F17).

reviewEngineContract('fake engine (metered)', () => fakeEngineUnderTest());
reviewEngineContract('fake engine (unmetered)', () => fakeEngineUnderTest({ metered: false }));

const USD = 1_000_000;
const DAY_START = Date.parse('2026-03-02T00:00:00Z');
const T0 = DAY_START + 10 * 3_600_000;
const OWNER = '01HZZZZZZZZZZZZZZZZZZZZZZZ';
const who: Principal = { id: OWNER as Ulid, kind: 'local' };
const estimate: CostEstimate = { p50Micros: 0.1 * USD, p90Micros: 0.2 * USD, turnsP90: 5, wallMsP90: 60_000, basis: 'heuristic', sampleSize: 0, billing: 'api-key' };
const payload: ReviewRunPayload = { source: 'github-contoso', repo: 'contoso/web-app', number: 101, trigger: 'unattended', engineId: FAKE_ENGINE_ID, model: FAKE_MODEL, estimate };

/** The worker's review path with the real queue and ledger on an in-memory database, and `engines` as the registry. */
function rig(engines: ReturnType<typeof createRegistry<ReviewEngine>>) {
  const now = (): number => T0;
  const db = openMemoryStorage();
  const ulid = createUlids({ now });
  const queue = createJobQueue({ store: createSqliteJobStore(db), now, ulid });
  const ledgerStore = createSqliteLedgerStore({ db, ulid, localDay: (at) => new Date(at).toISOString().slice(0, 10) });
  const ledger = createCostLedger({ store: ledgerStore, ownerId: OWNER, now, day: () => ({ start: DAY_START, end: DAY_START + 24 * 3_600_000 }), policy: () => ({ capsFor: () => ({ global: {} }) }) });
  const handler = createReviewRunHandler({ engines, ledger, now });
  return {
    queue,
    rows: () => ledgerStore.read((tx) => tx.entries()),
    async runOne(): Promise<Ulid> {
      const job = await queue.enqueue('review.run', 1, payload, who);
      const lease = await queue.lease(['review.run'], 'w', 60_000, handler.admit);
      if (lease) await dispatchLease(lease, handler, new AbortController().signal, { now });
      return job.id;
    },
  };
}

describe('the fake engine registered from a test registration', () => {
  it('joins the registry the product builds, and is refused a second time', async () => {
    const { engines, settingKeys } = await createRegistrations({});
    const before = engines.list().length;
    const registered = registerFakeEngine(engines, settingKeys);
    expect(engines.get(FAKE_ENGINE_ID)).toBe(registered);
    expect(engines.list()).toHaveLength(before + 1);
    expect(() => registerFakeEngine(engines, settingKeys)).toThrow(/already|duplicate/i);
  });

  it('runs through the worker review path: the job succeeds, and the ledger reserves the P90 then settles the real cost', async () => {
    const { engines, settingKeys } = await createRegistrations({});
    registerFakeEngine(engines, settingKeys);
    const r = rig(engines);
    const id = await r.runOne();
    expect(await r.queue.get(id)).toMatchObject({ state: 'succeeded' });
    const rows = r.rows();
    expect(rows.map((x) => x.kind)).toEqual(['reserve', 'settle']);
    expect(rows[0]).toMatchObject({ runId: id, micros: 0.2 * USD, trigger: 'unattended' });
    expect(rows[1]).toMatchObject({ runId: id, kind: 'settle', micros: TURNS * MICROS_PER_TURN });
  });

  it('records a failed run as failed and still settles what it used', async () => {
    const { engines, settingKeys } = await createRegistrations({});
    registerFakeEngine(engines, settingKeys, { outcome: 'error' });
    const r = rig(engines);
    const id = await r.runOne();
    expect(await r.queue.get(id)).toMatchObject({ state: 'failed', reason: expect.stringMatching(/told to fail/) });
    expect(r.rows().map((x) => x.kind)).toEqual(['reserve', 'settle']);
  });

  it('is named nowhere in the product source or the shipped registration file', () => {
    const repo = fileURLToPath(new URL('../../', import.meta.url));
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        if (name === 'node_modules' || name === 'dist') return [];
        return statSync(path).isDirectory() ? walk(path) : /\.(ts|tsx|json)$/.test(name) ? [path] : [];
      });
    const roots = ['server/src', 'web/src', 'packages/core/src', 'packages/contracts/src', 'packages/shared/src'];
    const mentions = roots.flatMap((r) => walk(join(repo, r))).filter((f) => /fake-engine|registerFakeEngine|createFakeReviewEngine/.test(readFileSync(f, 'utf8'))).map((f) => relative(repo, f));
    expect(mentions).toEqual([]);
  });
});

describe('the sample urgency criterion (fixtures/packs/sample.json)', () => {
  const pack = JSON.parse(readFileSync(fileURLToPath(new URL('../../fixtures/packs/sample.json', import.meta.url)), 'utf8')) as { packVersion: string; schemaVersion: string; criteria: unknown[] };

  it('is an urgency criterion that meets the rules every criterion in every pack must', () => {
    expect(pack.criteria.map((c) => (c as { kind: string }).kind)).toContain('urgency');
    for (const c of pack.criteria) expect(criterionProblems(c), (c as { id: string }).id).toEqual([]);
  });

  it('declares the pack and criteria schema versions it was written against', () => {
    expect(pack.packVersion).toMatch(/^\d+\.\d+\.\d+$/);
    expect(pack.schemaVersion).toBe('1.0.0');
  });
});

