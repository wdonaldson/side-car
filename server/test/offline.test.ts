import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { JobHandler, Principal, Ulid } from '@prdash/contracts';
import { memoryDestination } from '@prdash/core';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { JobWaitError, createJobQueue, createMemoryJobStore, createUlids, dispatchLease } from '../src/sections/storage/index.js';

// Offline (AC-F00-6.2, docs/architecture/quality-attributes.md), as far as it exists today. With the mock `offline`
// scenario every platform call is reset, as when the network is down. Proven here: the local service keeps serving
// the shell and answering health; a job that needs the platform waits with the reason `network` (it is not failed, not
// retried in a loop, and does not use up an attempt), says so once, and runs when the network is back.
// Not here yet (listed as coming in the budgets table): cached PRs stay readable and are marked stale (needs the PR
// cache, F01), the per-source "failed to sync, retry" state in the UI, and the banner.

const T0 = Date.parse('2026-03-02T10:00:00Z');
const who: Principal = { id: '01HZZZZZZZZZZZZZZZZZZZZZZZ' as Ulid, kind: 'local' };
const dirs: string[] = [];
const mocks: MockGithub[] = [];
afterEach(async () => {
  while (mocks.length > 0) await mocks.pop()?.close();
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

const offlineMock = async (): Promise<{ mock: MockGithub; url: string }> => {
  const mock = await createMockGithub({ scenario: loadScenario('offline'), logDestination: memoryDestination() });
  mocks.push(mock);
  return { mock, url: await mock.listen(0) };
};

/** What a client sees when the connection is dropped or refused: the fetch error's cause carries the code (a dropped connection reads as a socket error). */
const networkDown = (e: unknown): boolean => {
  const code = (e as { cause?: { code?: string } }).cause?.code;
  return code === 'UND_ERR_SOCKET' || code === 'ECONNRESET' || code === 'ECONNREFUSED' || code === 'ENOTFOUND' || code === 'ETIMEDOUT' || code === 'EAI_AGAIN';
};

describe('offline @AC-F00-6.2', () => {
  it('the mock offline scenario really drops the connection', async () => {
    const { url } = await offlineMock();
    const err = await fetch(`${url}/user`, { headers: { authorization: 'Bearer mock-token-priya' } }).then(() => undefined, (e: unknown) => e);
    expect(err).toBeDefined();
    expect(networkDown(err)).toBe(true);
  });

  it('the service keeps serving the shell and answering health while the platforms are unreachable', async () => {
    await offlineMock();
    const webRoot = mkdtempSync(join(tmpdir(), 'prdash-offline-'));
    dirs.push(webRoot);
    writeFileSync(join(webRoot, 'index.html'), '<!doctype html><title>PR Review Dash</title>');
    const token = 'offline-test-token-0123456789';
    const app = await buildApp({ token, webRoot });
    try {
      expect((await app.inject({ url: `/?token=${token}` })).statusCode).toBe(200);
      const health = await app.inject({ url: '/api/health', cookies: { prdash_token_80: token } });
      expect(health.statusCode).toBe(200);
      expect(health.json()).toEqual({ ok: true });
    } finally {
      await app.close();
    }
  });

  it('a job that needs the platform waits with the reason network, says so once, and runs when the network is back', async () => {
    const { mock, url } = await offlineMock();
    const clock = { now: T0 };
    const queue = createJobQueue({ store: createMemoryJobStore(), now: () => clock.now, ulid: createUlids({ now: () => clock.now }) });
    const told: string[] = [];
    let fetched = 0;
    const handler: JobHandler = {
      kind: 'sync.poll',
      payloadVersions: [1],
      async handle() {
        try {
          const res = await fetch(`${url}/user`, { headers: { authorization: 'Bearer mock-token-priya' } });
          fetched += res.status === 200 ? 1 : 0;
        } catch (e) {
          if (networkDown(e)) throw new JobWaitError('network', 'The platform is unreachable.', 30_000);
          throw e;
        }
      },
    };
    const run = async (): Promise<void> => {
      const lease = await queue.lease(['sync.poll'], 'worker-1', 60_000);
      if (lease === null) throw new Error('expected a lease');
      await dispatchLease(lease, handler, new AbortController().signal, { now: () => clock.now, onWaiting: (_j, reason, first) => told.push(`${reason}:${first}`) });
    };

    const job = await queue.enqueue('sync.poll', 1, {}, who);
    await run();
    // Honest state: waiting, because of the network; no attempt burnt; retry time set.
    expect(await queue.get(job.id)).toMatchObject({ state: 'waiting', reason: 'network', attempt: 0, notBefore: T0 + 30_000 });
    expect(await queue.depth()).toEqual({ waiting: 1 });
    expect(told).toEqual(['network:true']);

    // Still offline at the retry time: still waiting, and nothing is recorded a second time.
    clock.now = T0 + 30_000;
    await run();
    expect(await queue.get(job.id)).toMatchObject({ state: 'waiting', reason: 'network', attempt: 0 });
    expect(told).toEqual(['network:true', 'network:false']);

    // The network is back (and the machine woke: the worker wakes network waits): the job runs and succeeds.
    mock.loadScenario(loadScenario('default'));
    expect(await queue.wakeWaiting('network')).toBe(1);
    await run();
    expect(fetched).toBe(1);
    expect(await queue.get(job.id)).toMatchObject({ state: 'succeeded' });
  });
});
