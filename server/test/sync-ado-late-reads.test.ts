/* eslint-disable @typescript-eslint/no-explicit-any */
import { Secret, createLoggerFactory, memoryDestination } from '@prdash/core';
import { createMockAdo, type MockAdo } from '@prdash/mock-ado';
import { loadScenario } from '@prdash/mock-shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAdoConnector } from '../src/sections/connectors/index.js';
import { SYNC_OVERLAP_MS, THREAD_MAX_AGE_MS } from '../src/sections/connectors/adapters/ado/search.js';
import {
  createSqliteInvolvementStore, createSqlitePullRequestStore, createSqliteSourceIdentityStore, createSqliteSourceStore, createSqliteSyncStateStore, createUnitOfWork, openMemoryStorage, registerStorageRepositories, type Db,
} from '../src/sections/storage/index.js';
import { DEFAULT_OVERLAP_MS, adoPlatform, createCycle, createPrCache, createSourcesService, githubPlatform } from '../src/sections/sync/index.js';

// F01 T053 (#577), review of #587: the Azure DevOps connector reads a PR's threads up to THREAD_MAX_AGE_MS after a comment, while sync
// polls from its cursor minus five minutes. A change the connector finds late must still reach the cache, whatever the cursor has done in
// the meantime, and whatever happens to the cycle that was handed it. Here the real connector, the real cycle (with its moving cursor)
// and the real cache run against the mock Azure DevOps, with one clock that the connector, the cycle and the mock share.

const T0 = Date.UTC(2026, 2, 2, 10);
const MIN = 60_000;
const POLL = 5 * MIN;
const BILLING = 'Billing Platform';
const TOKEN = 'mock-ado-pat-tomas';
/** The worst a change can wait: the connector's own age limit, then the poll that picks it up. */
const WORST = THREAD_MAX_AGE_MS + POLL;

let ado: MockAdo;
let db: Db;
let now: number;
let failFetches: boolean;
let sourceId: string;
let cache: ReturnType<typeof createPrCache>;
let cycle: ReturnType<typeof createCycle>;

const iso = (t: number): string => new Date(t).toISOString().replace('.000Z', 'Z');
const prOf = (id: number): any => ado.world.allPrs().find((x) => x.pr.id === id)?.pr;

beforeEach(async () => {
  now = T0;
  failFetches = false;
  const scenario = JSON.parse(JSON.stringify(loadScenario('default'))) as any;
  ado = await createMockAdo({ scenario, flavor: 'services', logDestination: memoryDestination() });
  const url = await ado.listen(0);
  db = openMemoryStorage();
  let n = 0;
  const ulid = (): never => `ULID${String(++n).padStart(8, '0')}` as never;
  const registry = createUnitOfWork(db);
  registerStorageRepositories(registry, { now: () => now, ulid, localDay: () => '2026-03-02' });
  const logs = createLoggerFactory({ destination: memoryDestination(), level: 'debug' });
  // One connector for the whole run, as the registry holds one: what it remembers between polls is what is on trial.
  const real = createAdoConnector({ logs, now: () => now });
  const connector = {
    ...real,
    create: (src: any, tokens: any) => {
      const made = real.create(src, tokens);
      // The platform goes away after the threads were read and before the PR is fetched.
      const getPrDetail = (...a: Parameters<typeof made.reads.getPrDetail>) => (failFetches ? Promise.reject(Object.assign(new Error('the platform is unreachable'), { code: 'unreachable' })) : made.reads.getPrDetail(...a));
      return { ...made, reads: { ...made.reads, getPrDetail } };
    },
  };
  const connectors = { list: () => [connector] };
  const credentials = { tokenSource: () => ({ getToken: () => Promise.resolve(new Secret(TOKEN)) }) };
  const sources = createSqliteSourceStore({ db });
  const identities = createSqliteSourceIdentityStore({ db });
  const service = createSourcesService({ stores: { sources, identities }, unitOfWork: registry.forSection('sync'), connectors, platforms: [githubPlatform, adoPlatform], credentials, ownerId: 'owner-1', now: () => now });
  cache = createPrCache({ unitOfWork: registry.unitOfWork(), stores: { pullRequests: createSqlitePullRequestStore({ db, now: () => now }), involvement: createSqliteInvolvementStore({ db }) }, now: () => now });
  cycle = createCycle({
    stores: { sources, identities, state: createSqliteSyncStateStore({ db }) }, unitOfWork: registry.unitOfWork(), cache, connectors, credentials,
    excluded: () => Promise.resolve(false), reservePercent: () => Promise.resolve(5), now: () => now, ulid,
  });
  sourceId = (await service.add({ platform: 'ado', edition: 'ado-services', url: `${url}/contoso` })).source.id;
  keys.host = new URL(url).host;
});
afterEach(async () => {
  await ado.close();
  db.close();
});

const keys = { host: '' };
const key = (id: number): any => `ado:${keys.host}/contoso/${BILLING}/billing-api!${id}`;

async function poll(): Promise<void> {
  const r = await cycle.run(sourceId, { trigger: 'scheduled', signal: new AbortController().signal } as any);
  if (!failFetches) expect(r.state).toBe('ok');
}
/** Sync's own rhythm: a poll every five minutes until `until`. */
async function pollUntil(until: number, done: () => Promise<boolean>): Promise<number | undefined> {
  while (now < until) {
    now += POLL;
    await poll();
    if (await done()) return now;
  }
  return undefined;
}
const detailOf = async (id: number): Promise<any> => (await cache.get(key(id)))?.detail;
const comment = (id: number, at: number, content = 'A late thought'): void => {
  prOf(id).threads.push({ id: 900 + prOf(id).threads.length, status: 'active', filePath: null, line: null, iteration: null, properties: {}, comments: [{ id: 1, parentCommentId: 0, author: 'jun-takeda', content, publishedDate: iso(at), commentType: 'text' }] });
};
const holds = async (id: number, content: string): Promise<boolean> => ((await detailOf(id))?.threads ?? []).some((t: any) => t.comments.some((c: any) => c.body === content || c.content === content));

describe('Azure DevOps changes found late reach the cache through the real sync cycle @AC-F01-3.1', () => {
  it('uses the overlap sync uses', () => {
    expect(SYNC_OVERLAP_MS).toBe(DEFAULT_OVERLAP_MS);
  });

  it('shows comments posted early in the window even when the cursor has moved past them before the thread is read', async () => {
    await poll(); // the first sync: every open PR, its threads read at T0
    const open = [2001, 2002, 2003]; // the open PRs of the billing-api repo
    const posted = T0 + MIN;
    for (const id of open) comment(id, posted, `late-${id}`);
    // Another PR moves at +10 minutes, which moves sync's cursor past the comments' times; the threads are read at their own turns.
    const mover = open[0] as number;
    const pr = prOf(mover);
    pr.iterations.push({ ...pr.iterations.at(-1), id: pr.iterations.length + 1, createdDate: iso(T0 + 10 * MIN), reason: 'push', sourceCommit: 'abcdef0123456789abcdef0123456789abcdef01' });
    const everyoneHas = async (): Promise<boolean> => (await Promise.all(open.map((id) => holds(id, `late-${id}`)))).every(Boolean);
    const seenAt = await pollUntil(posted + WORST, everyoneHas);
    expect(seenAt, 'every comment reached the cache').toBeDefined();
    expect((seenAt as number) - posted).toBeLessThanOrEqual(WORST);
  });

  it('shows a label added to a PR that has no new time anywhere (list fields moved, nothing else)', async () => {
    await poll();
    const after = (await detailOf(2003))?.labels ?? [];
    expect(after).not.toContain('needs-docs');
    // Something else moves the cursor first, then the label is added.
    comment(2001, T0 + 2 * MIN, 'noise');
    now += POLL; await poll();
    prOf(2003).labels.push('needs-docs');
    const seenAt = await pollUntil(now + WORST, async () => ((await detailOf(2003))?.labels ?? []).includes('needs-docs'));
    expect(seenAt, 'the label reached the cache').toBeDefined();
    // The list shows a label at once, so the next poll has it.
    expect((seenAt as number) - (T0 + POLL)).toBeLessThanOrEqual(2 * POLL);
  });

  it('keeps a change owed when the cycle that read it cannot fetch the PR, until a cycle stores it', async () => {
    await poll();
    now += POLL; await poll();
    prOf(2003).labels.push('needs-docs');
    prOf(2002).title = 'A new title for the review';
    // The poll reads both PRs (their list fields moved), then the platform is out of reach for the fetches. Twice.
    failFetches = true;
    for (let i = 0; i < 2; i += 1) { now += POLL; await poll(); }
    expect(((await detailOf(2003))?.labels ?? [])).not.toContain('needs-docs');
    failFetches = false;
    now += POLL; await poll();
    expect(((await detailOf(2003))?.labels ?? [])).toContain('needs-docs');
    expect((await detailOf(2002))?.title).toBe('A new title for the review');
  });

  it('stops hinting a PR once sync has stored it: a quiet PR costs no fetches', async () => {
    await poll();
    prOf(2003).labels.push('needs-docs');
    now += POLL; await poll();
    const fetches = async (): Promise<number> => {
      ado.requestLog.clear();
      now += POLL; await poll();
      if (process.env['DBG']) console.log('REQ', ado.requestLog.list().map((r: any) => JSON.stringify(r).slice(0, 120)));
      return ado.requestLog.list().filter((r: any) => /\/pullRequests\/2003(\?|$)/.test(String(r.path ?? r.url ?? ''))).length;
    };
    // The poll after the store may fetch it once more (the overlap sync keeps); then the cursor is behind it and nothing asks for it.
    await fetches();
    expect(await fetches()).toBe(0);
    expect(await fetches()).toBe(0);
  });
});
