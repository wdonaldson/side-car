import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CostEstimate } from '@prdash/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readWorkerHeartbeats } from '../../storage/index.js';
import { pausePath } from '../pause.js';
import { alive, launcherEnv, openTestDb, prdashCli, repo, scaled, serialPm2, until } from './pm2-helpers.js';

// @AC-F00-9.4: with the app running under PM2 and no UI open, the user can pause everything from the command line,
// only one worker runs jobs, and `prdash status` says what is going on. (The sleep, wake, credential, gate and clean-up
// rules are in lifecycle.test.ts and cleanup.test.ts.)

const dataDir = mkdtempSync(join(tmpdir(), 'prdash-bg-'));
const scenarioFile = join(dataDir, 'scenario.json');
const env = launcherEnv(dataDir, { PRDASH_ENGINE: 'mock', PRDASH_MOCK_SCENARIO: scenarioFile });
const dbPath = join(dataDir, 'review-queue.db');
let started = false;
const estimate: CostEstimate = { p50Micros: 300_000, p90Micros: 450_000, turnsP90: 11, wallMsP90: 60_000, basis: 'heuristic', sampleSize: 0, billing: 'api-key' };
const payload = { source: 'github-contoso', repo: 'contoso/web-app', number: 101, trigger: 'unattended', engineId: 'mock', model: 'mock-model', estimate };

beforeAll(() => {
  writeFileSync(scenarioFile, JSON.stringify({
    engine: {
      model: 'mock-model', stepMs: 300, rates: { inMicrosPerMTok: 3_000_000, outMicrosPerMTok: 15_000_000 },
      scripts: [{ repo: 'contoso/web-app', number: 101, turns: 10, tokensPerTurn: { in: 10_000, out: 500 }, findings: [] }],
    },
  }));
});
afterAll(async () => {
  if (started) await prdashCli(env, 'stop').catch(() => undefined);
  rmSync(dataDir, { recursive: true, force: true });
});

serialPm2();

// Windows is best effort until PM2 signal handling is proven there (ADR-0020), so the tests that run the real PM2 skip on it.
describe.skipIf(process.platform === 'win32')('the background worker under PM2 (AC-F00-9.4)', () => {
  it('pauses from the command line: nothing is leased while paused, a running review is cancelled, and resume carries on', async () => {
    await prdashCli(env, 'start');
    started = true;
    await until('the worker', () => readWorkerHeartbeats(dbPath).at(-1)?.pid);
    const t = await openTestDb(dataDir);

    // A review starts, then the user pauses everything.
    const running = await t.queue.enqueue('review.run', 1, payload, t.principal, { dedupeKey: 'a' });
    await until('the review to start', async () => (await t.queue.get(running.id))?.state === 'running');
    expect((await prdashCli(env, 'pause')).stdout).toMatch(/paused/i);
    expect(existsSync(pausePath(dataDir))).toBe(true);
    await until('the review to be cancelled', async () => (await t.queue.get(running.id))?.state === 'cancelled', 15_000);
    expect(await t.queue.get(running.id)).toMatchObject({ state: 'cancelled', reason: 'paused' });

    // While paused a new job is not started.
    const held = await t.queue.enqueue('review.run', 1, { ...payload, number: 102 }, t.principal, { dedupeKey: 'b' });
    await new Promise((r) => setTimeout(r, 2500));
    expect((await t.queue.get(held.id))?.state).toBe('queued');

    // Status says so, without a service or a worker answering.
    const status = (await prdashCli(env, 'status')).stdout;
    expect(status).toMatch(/service\s+running/);
    expect(status).toMatch(/worker\s+running/);
    expect(status).toMatch(/paused\s+yes/);
    expect(status).toMatch(/queued 8/); // the held review, and the Activity prune, History prune, search index, change-event prune, quota housekeeping, sync reconcile and directory refresh
    expect(status).not.toMatch(/token=/);

    // Resume: the held job runs to the end.
    expect((await prdashCli(env, 'resume')).stdout).toMatch(/resumed/i);
    expect(existsSync(pausePath(dataDir))).toBe(false);
    await until('the held job to finish', async () => (await t.queue.get(held.id))?.state === 'succeeded', 30_000);
    expect((await prdashCli(env, 'status')).stdout).toMatch(/paused\s+no/);
    t.db.close();
  }, scaled(120_000));

  it('does not run a second worker on the same data dir: it exits with the code PM2 does not restart, and the first carries on', async () => {
    const first = readWorkerHeartbeats(dbPath).at(-1)?.pid as number;
    const child = spawn(process.execPath, ['--import', 'tsx', join(repo, 'server/src/bin/worker.ts')], { cwd: repo, env, stdio: 'ignore' });
    const code = await new Promise<number | null>((resolve) => child.once('exit', resolve));
    expect(code).toBe(75);
    expect(alive(first)).toBe(true);
    expect(readWorkerHeartbeats(dbPath).at(-1)?.pid).toBe(first);
    const logs = (await prdashCli(env, 'logs', '-n', '50')).stdout;
    expect(logs).toMatch(/worker\.another-instance/);
  }, scaled(60_000));
});
