import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REVIEW_ENGINE_CONTRACT_VERSION, type ReviewEngine } from '@prdash/contracts';
import { createLoggerFactory, createRegistry, memoryDestination } from '@prdash/core';
import { createMockEngine } from '@prdash/mock-engine';
import { afterEach, describe, expect, it } from 'vitest';
import { createRegistrations } from '../src/registrations.js';
import { REVIEW_RUN_KIND, REVIEW_RUN_PAYLOAD_VERSION, type ReviewRunPayload } from '../src/sections/agent-runner/index.js';
import { createActivity } from '../src/sections/activity/index.js';
import { ManualReviewError, parsePrRef, queueManualReview } from '../src/sections/service/manual-review.js';
import { setPaused } from '../src/sections/service/pause.js';
import { startWorker } from '../src/sections/service/process.js';
import { MIGRATIONS, createJobQueue, createSqliteActivityStore, createSqliteJobStore, createUlids, openExistingDatabase, openStorage, readPrincipalId } from '../src/sections/storage/index.js';
import { workerCompose } from '../src/worker-handlers.js';

// `prdash run <pr>` (ADR-0020, ADR-0009): queue one manual review. A manual run is the person's own request: it does not
// wait for active hours, and the cost breaker does not hold it. Pause all still wins, and the command says so.

const SAT_10_ET = Date.parse('2026-03-07T15:00:00Z'); // outside the default active hours
const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'prdash-run-'));
  dirs.push(d);
  return d;
};
const scenario = {
  engine: { model: 'mock-model', stepMs: 0, rates: { inMicrosPerMTok: 3_000_000, outMicrosPerMTok: 15_000_000 }, scripts: [{ repo: 'acme/api', number: 101, turns: 2, tokensPerTurn: { in: 1000, out: 100 }, findings: [] }] },
};
function engines(): ReturnType<typeof createRegistry<ReviewEngine>> {
  const r = createRegistry<ReviewEngine>({ contract: 'review-engine', hostVersion: REVIEW_ENGINE_CONTRACT_VERSION });
  r.register(createMockEngine({ scenario, stepMs: 0 }));
  return r;
}
async function migrated(now = SAT_10_ET): Promise<string> {
  const dir = tmp();
  const { db } = await openStorage({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.0.1', now: () => now });
  db.close();
  return dir;
}
const jobs = async (dir: string, now = SAT_10_ET) => {
  const db = openExistingDatabase(join(dir, 'review-queue.db')) as NonNullable<ReturnType<typeof openExistingDatabase>>;
  try {
    return await createJobQueue({ store: createSqliteJobStore(db), now: () => now, ulid: createUlids({ now: () => now }) }).list({ kind: REVIEW_RUN_KIND });
  } finally {
    db.close();
  }
};

describe('reading a pull request reference', () => {
  it.each([
    ['gh:github.com/acme/api#101', { source: 'gh:github.com', repo: 'acme/api', number: 101 }],
    ['acme/api#101', { source: 'gh:github.com', repo: 'acme/api', number: 101 }],
    ['https://github.com/acme/api/pull/101', { source: 'gh:github.com', repo: 'acme/api', number: 101 }],
    ['https://github.com/acme/api/pull/101/files', { source: 'gh:github.com', repo: 'acme/api', number: 101 }],
    ['https://ghe.contoso.com/acme/api/pull/7', { source: 'gh:ghe.contoso.com', repo: 'acme/api', number: 7 }],
    ['ado:dev.azure.com/contoso/payments/ledger#12', { source: 'ado:dev.azure.com', repo: 'contoso/payments/ledger', number: 12 }],
    ['https://dev.azure.com/contoso/payments/_git/ledger/pullrequest/12', { source: 'ado:dev.azure.com', repo: 'contoso/payments/ledger', number: 12 }],
  ])('%s', (text, expected) => {
    expect(parsePrRef(text)).toEqual(expected);
  });

  it.each(['', 'acme/api', 'acme/api#0', 'acme/api#x', '#12', 'gh:github.com/acme#5', 'https://github.com/acme/api/issues/5', 'a/b/c/d#4', 'ado:dev.azure.com/a/b#3'])('refuses %j with a message that shows the forms that work', (text) => {
    const run = (): unknown => parsePrRef(text);
    expect(run).toThrow(ManualReviewError);
    expect(run).toThrow(/acme\/api#101/);
  });
});

describe('prdash run', () => {
  it('queues one manual review.run job and returns its id', async () => {
    const dir = await migrated();
    const r = await queueManualReview({ dataDir: dir, now: () => SAT_10_ET, engines: engines(), pr: 'gh:github.com/acme/api#101' });
    expect(r).toMatchObject({ pr: { source: 'gh:github.com', repo: 'acme/api', number: 101 }, engineId: 'mock', model: 'default', alreadyQueued: false, paused: false });
    expect(r.jobId).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    const [job] = await jobs(dir);
    expect(job?.id).toBe(r.jobId);
    expect(job?.state).toBe('queued');
    expect(job?.payload).toMatchObject({ source: 'gh:github.com', repo: 'acme/api', number: 101, trigger: 'manual', engineId: 'mock', model: 'default' });
    expect((job?.payload as { estimate: { turnsP90: number } }).estimate.turnsP90).toBeGreaterThan(0);
  });

  it('records it in Activity as a queued run, so the click-equivalent is visible', async () => {
    const dir = await migrated();
    await queueManualReview({ dataDir: dir, now: () => SAT_10_ET, engines: engines(), pr: 'acme/api#101' });
    const db = openExistingDatabase(join(dir, 'review-queue.db')) as NonNullable<ReturnType<typeof openExistingDatabase>>;
    const principal = { id: readPrincipalId(db), kind: 'local' as const };
    const entries = await createActivity({ store: createSqliteActivityStore(db), clock: { now: () => SAT_10_ET, localDay: () => '2026-03-07' }, ids: { ulid: createUlids({ now: () => SAT_10_ET }) } }).query.list(principal, { limit: 10 });
    db.close();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ subject: 'gh:github.com/acme/api#101', data: { kind: 'agent-run', phase: 'queued', engine: 'mock' } });
  });

  it('does not queue the same review twice while one is waiting or running: it says which job it is', async () => {
    const dir = await migrated();
    const first = await queueManualReview({ dataDir: dir, now: () => SAT_10_ET, engines: engines(), pr: 'acme/api#101' });
    const again = await queueManualReview({ dataDir: dir, now: () => SAT_10_ET, engines: engines(), pr: 'https://github.com/acme/api/pull/101' });
    expect(again).toMatchObject({ jobId: first.jobId, alreadyQueued: true });
    expect(await jobs(dir)).toHaveLength(1);
    expect((await queueManualReview({ dataDir: dir, now: () => SAT_10_ET, engines: engines(), pr: 'acme/api#102' })).alreadyQueued).toBe(false);
    expect(await jobs(dir)).toHaveLength(2);
  });

  it('uses the engine and model it is told to, and names the engines there are when it is told a wrong one', async () => {
    const dir = await migrated();
    const r = await queueManualReview({ dataDir: dir, now: () => SAT_10_ET, engines: engines(), pr: 'acme/api#101', engineId: 'mock', model: 'mock-model' });
    expect(r.model).toBe('mock-model');
    await expect(queueManualReview({ dataDir: dir, now: () => SAT_10_ET, engines: engines(), pr: 'acme/api#103', engineId: 'nope' })).rejects.toThrow(/engine "nope".*mock/s);
  });

  it('says plainly when there is no engine, no database, or a database from another version', async () => {
    const dir = await migrated();
    const none = createRegistry<ReviewEngine>({ contract: 'review-engine', hostVersion: REVIEW_ENGINE_CONTRACT_VERSION });
    await expect(queueManualReview({ dataDir: dir, now: () => SAT_10_ET, engines: none, pr: 'acme/api#101' })).rejects.toThrow(/No review engine is installed/);
    await expect(queueManualReview({ dataDir: join(tmp(), 'nothing'), now: () => SAT_10_ET, engines: engines(), pr: 'acme/api#101' })).rejects.toThrow(/prdash start/);
    const old = tmp();
    const { db } = await openStorage({ dataDir: old, migrations: MIGRATIONS.slice(0, 2), appVersion: '0.0.1', now: () => SAT_10_ET });
    db.close();
    await expect(queueManualReview({ dataDir: old, now: () => SAT_10_ET, engines: engines(), pr: 'acme/api#101' })).rejects.toThrow(/prdash upgrade/);
    expect(await jobs(old)).toEqual([]);
  });

  it('queues while paused, and says the pause is still on, since pause all stops every background run', async () => {
    const dir = await migrated();
    setPaused(dir, true);
    const r = await queueManualReview({ dataDir: dir, now: () => SAT_10_ET, engines: engines(), pr: 'acme/api#101' });
    expect(r.paused).toBe(true);
    expect((await jobs(dir))[0]?.state).toBe('queued');
  });

  it('runs on a Saturday, outside active hours, because it is manual; the same job queued as unattended waits', async () => {
    const dir = await migrated();
    const clock = { now: SAT_10_ET };
    const { settingKeys } = await createRegistrations({});
    const reg = engines();
    const worker = await startWorker({
      dataDir: dir, appVersion: '0.0.1', now: () => clock.now, logs: createLoggerFactory({ destination: memoryDestination() }),
      schedule: () => () => undefined,
      compose: workerCompose({ engines: reg, settingKeys, now: () => clock.now }),
    });
    try {
      const manual = await queueManualReview({ dataDir: dir, now: () => clock.now, engines: reg, pr: 'acme/api#101' });
      const base = (await worker.queue.list({ kind: REVIEW_RUN_KIND })).find((j) => j.id === manual.jobId)?.payload as ReviewRunPayload;
      const who = { id: readPrincipalIdOf(dir), kind: 'local' as const };
      const auto = await worker.queue.enqueue(REVIEW_RUN_KIND, REVIEW_RUN_PAYLOAD_VERSION, { ...base, number: 102, trigger: 'unattended' }, who);
      await worker.poll();
      for (let i = 0; i < 50; i++) {
        const job = (await worker.queue.list({ kind: REVIEW_RUN_KIND })).find((j) => j.id === manual.jobId);
        if (job?.state === 'succeeded') break;
        await new Promise((r) => setTimeout(r, 20));
      }
      const after = await worker.queue.list({ kind: REVIEW_RUN_KIND });
      expect(after.find((j) => j.id === manual.jobId)?.state).toBe('succeeded');
      expect(['queued', 'deferred']).toContain(after.find((j) => j.id === auto.id)?.state); // gated: it is Saturday, outside active hours; never ran
    } finally {
      await worker.stop({ graceMs: 0 });
    }
  });
});

function readPrincipalIdOf(dir: string): ReturnType<typeof readPrincipalId> {
  const db = openExistingDatabase(join(dir, 'review-queue.db')) as NonNullable<ReturnType<typeof openExistingDatabase>>;
  try {
    return readPrincipalId(db);
  } finally {
    db.close();
  }
}
