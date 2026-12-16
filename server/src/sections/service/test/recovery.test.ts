import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CostEstimate } from '@prdash/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readWorkerHeartbeats } from '../../storage/index.js';
import { alive, launcherEnv, openTestDb, prdashCli, scaled, serialPm2, until } from './pm2-helpers.js';

// @AC-F00-9.2: Given the worker is killed mid-run, when PM2 restarts it, then leased jobs are recovered or re-queued
// exactly once, and no run is double-billed. The real PM2 starts the real worker on a temp data dir with the mock engine;
// the test kills the worker with SIGKILL while a review is running and watches the job and the cost ledger.
// An integration test (declared in ac-proof.json) rather than Playwright: nothing in it is a screen.

const dataDir = mkdtempSync(join(tmpdir(), 'prdash-recover-'));
const scenarioFile = join(dataDir, 'scenario.json');
const TURNS = 10;
const STEP_MS = 300;
const PER_TURN_MICROS = 10_000 * 3 + Math.round((500 * 15) / 1) ; // 10k in at $3/M + 500 out at $15/M = 30000 + 7500
const env = launcherEnv(dataDir, { PRDASH_ENGINE: 'mock', PRDASH_MOCK_SCENARIO: scenarioFile });
const dbPath = join(dataDir, 'review-queue.db');
let started = false;

const estimate: CostEstimate = { p50Micros: 300_000, p90Micros: 450_000, turnsP90: 11, wallMsP90: 60_000, basis: 'heuristic', sampleSize: 0, billing: 'api-key' };

beforeAll(() => {
  writeFileSync(scenarioFile, JSON.stringify({
    engine: {
      model: 'mock-model', stepMs: STEP_MS, rates: { inMicrosPerMTok: 3_000_000, outMicrosPerMTok: 15_000_000 },
      scripts: [{ repo: 'contoso/web-app', number: 101, turns: TURNS, tokensPerTurn: { in: 10_000, out: 500 }, findings: [{ path: 'src/a.ts', line: 1, severity: 'info', title: 'Example', body: 'Example finding.' }] }],
    },
  }));
});
afterAll(async () => {
  if (started) await prdashCli(env, 'stop').catch(() => undefined);
  rmSync(dataDir, { recursive: true, force: true });
});

serialPm2();

// Windows is best effort until PM2 signal handling is proven there (ADR-0020), so the tests that run the real PM2 skip on it.
describe.skipIf(process.platform === 'win32')('the worker is killed while a review runs (AC-F00-9.2)', () => {
  it('is restarted by PM2, recovers the job once, finishes it once and charges it once', async () => {
    await prdashCli(env, 'start');
    started = true;
    const first = await until('the first worker', () => readWorkerHeartbeats(dbPath).at(-1)?.pid);

    const t = await openTestDb(dataDir);
    const job = await t.queue.enqueue('review.run', 1, {
      source: 'github-contoso', repo: 'contoso/web-app', number: 101, trigger: 'unattended', engineId: 'mock', model: 'mock-model', estimate,
    }, t.principal);
    const kinds = (): string[] => t.ledger.read((tx) => tx.entries()).filter((e) => e.runId === job.id).map((e) => e.kind);

    // The worker leased it and reserved its cost; the engine is mid-run. Kill the worker the hard way.
    await until('the reservation', () => kinds().includes('reserve'));
    expect(await t.queue.get(job.id)).toMatchObject({ state: 'running' });
    process.kill(first, 'SIGKILL');
    await until('the old worker to die', () => !alive(first), 10_000);

    // PM2 restarts it; the new worker takes over the stale lock, recovers the job and runs it to the end.
    const second = await until('a restarted worker', () => {
      const pid = readWorkerHeartbeats(dbPath).at(-1)?.pid;
      return pid !== undefined && pid !== first ? pid : undefined;
    }, 40_000);
    expect(second).not.toBe(first);
    const done = await until('the job to finish', async () => {
      const j = await t.queue.get(job.id);
      return j?.state === 'succeeded' ? j : undefined;
    }, 60_000);

    // Once: one recovery (attempt 1), one reservation, one settlement, one charge.
    expect(done.attempt).toBe(1);
    expect(kinds()).toEqual(['reserve', 'settle']);
    const settle = t.ledger.read((tx) => tx.entries()).find((e) => e.runId === job.id && e.kind === 'settle');
    expect(settle?.micros).toBe(TURNS * PER_TURN_MICROS);
    const charged = t.ledger.read((tx) => tx.entries()).filter((e) => e.runId === job.id && e.kind === 'settle').reduce((n, e) => n + e.micros, 0);
    expect(charged).toBe(TURNS * PER_TURN_MICROS);
    expect(t.ledger.read((tx) => tx.entries()).filter((e) => e.kind === 'reserve')).toHaveLength(1);

    // And it does not run again: a later look finds the same single settlement.
    await new Promise((r) => setTimeout(r, 2500));
    expect(kinds()).toEqual(['reserve', 'settle']);
    expect((await t.queue.list({ kind: 'review.run' })).map((j) => j.state)).toEqual(['succeeded']);
    t.db.close();
  }, scaled(150_000));
});
