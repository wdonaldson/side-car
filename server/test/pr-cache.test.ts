/* eslint-disable @typescript-eslint/no-explicit-any */
import type { ConnectorReads, InvolvementHit, SourceRef, SourceRow, TokenSource } from '@prdash/contracts';
import { Secret, createLoggerFactory, memoryDestination } from '@prdash/core';
import { createMockAdo, type MockAdo } from '@prdash/mock-ado';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAdoConnector, createGithubConnector } from '../src/sections/connectors/index.js';
import { createSqliteInvolvementStore, createSqlitePullRequestStore, createSqliteSourceStore, createUnitOfWork, openMemoryStorage, registerStorageRepositories, type Db } from '../src/sections/storage/index.js';
import { createPrCache, type PrCache } from '../src/sections/sync/index.js';

// F01 T014 against both mocks: PRs found by the involvement searches go into the cache, and sync running again and again
// leaves one row per PR, with the reasons the searches gave as a union.

const logs = createLoggerFactory({ destination: memoryDestination(), level: 'debug' });
const tokens = (value: string): TokenSource => ({ getToken: () => Promise.resolve(new Secret(value)) });
const all = async <T,>(it: AsyncIterable<T>): Promise<T[]> => {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
};

let github: MockGithub;
let ado: MockAdo;
let db: Db;
let cache: PrCache;
let now = Date.UTC(2026, 2, 2, 10);

interface World {
  ref: SourceRef;
  reads: ConnectorReads;
  platform: SourceRow['platform'];
}
let ghWorld: World;
let adoWorld: World;

beforeEach(async () => {
  now = Date.UTC(2026, 2, 2, 10);
  const scenario = JSON.parse(JSON.stringify(loadScenario('default')));
  github = await createMockGithub({ scenario, logDestination: memoryDestination() });
  ado = await createMockAdo({ scenario, flavor: 'services', logDestination: memoryDestination() });
  const ghUrl = await github.listen(0);
  const adoUrl = await ado.listen(0);
  ghWorld = { platform: 'github', ref: { sourceId: `gh:${new URL(ghUrl).host}`, baseUrl: ghUrl, edition: 'ghes' }, reads: createGithubConnector({ logs }).create({ sourceId: `gh:${new URL(ghUrl).host}`, baseUrl: ghUrl, edition: 'ghes' }, tokens('mock-token-priya')).reads };
  const adoRef: SourceRef = { sourceId: `ado:${new URL(adoUrl).host}/contoso`, baseUrl: `${adoUrl}/contoso`, edition: 'ado-services' };
  adoWorld = { platform: 'ado', ref: adoRef, reads: createAdoConnector({ logs }).create(adoRef, tokens('mock-ado-pat-tomas')).reads };

  db = openMemoryStorage();
  const registry = createUnitOfWork(db);
  registerStorageRepositories(registry, { now: () => now, ulid: () => 'ULID' as never, localDay: () => '2026-03-02' });
  for (const w of [ghWorld, adoWorld]) {
    await createSqliteSourceStore({ db }).put({ id: w.ref.sourceId, ownerId: 'owner-1', platform: w.platform, baseUrl: w.ref.baseUrl, edition: w.ref.edition ?? '', displayName: w.ref.sourceId, addedAt: now, lastDiscoveredAt: now, access: 'ok' });
  }
  cache = createPrCache({ unitOfWork: registry.forSection('sync'), stores: { pullRequests: createSqlitePullRequestStore({ db, now: () => now }), involvement: createSqliteInvolvementStore({ db }) }, now: () => now });
});
afterEach(async () => {
  await github.close();
  await ado.close();
  db.close();
});

/** One pass of what a cycle will do: find the PRs the user is in, read each, cache it with why. Each reason arrives as its own search result. */
async function pass(w: World): Promise<InvolvementHit[]> {
  const scopes: string[] = [];
  for await (const n of w.reads.discover(w.ref)) if (n.level === 'repo') scopes.push(n.naturalKey);
  const me = await w.reads.getIdentity();
  const hits = await all(w.reads.involvement(w.ref, scopes, new AbortController().signal));
  for (const hit of hits) {
    const detail = await w.reads.getPrDetail(hit.prKey);
    await cache.ingest({ detail, sourceId: w.ref.sourceId });
    await cache.recordInvolvement(me.platformUserId, hit.reasons.map((r) => ({ prKey: hit.prKey, reasons: [r] })));
  }
  return hits;
}

describe('the PR cache over both platforms', () => {
  it('holds one row per PR however many searches find it and however often sync runs @AC-F01-1.3', async () => {
    const first = [...(await pass(ghWorld)), ...(await pass(adoWorld))];
    const keys = [...new Set(first.map((h) => h.prKey))];
    expect(keys.length).toBeGreaterThan(1);
    expect(first.some((h) => h.reasons.length > 1)).toBe(true); // at least one PR was found by several searches

    for (let again = 0; again < 3; again++) {
      now += 300_000;
      await pass(ghWorld);
      await pass(adoWorld);
    }

    expect((db.prepare('SELECT count(*) AS n FROM pull_request').get() as { n: number }).n).toBe(keys.length);
    expect((await cache.list()).map((p) => p.prKey).sort()).toEqual([...keys].sort());
    const involvement = createSqliteInvolvementStore({ db });
    for (const hit of first) {
      const rows = await involvement.forPr(hit.prKey);
      expect(rows.map((r) => r.reason).sort(), hit.prKey).toEqual([...hit.reasons].sort());
      expect(new Set(rows.map((r) => `${r.accountId}/${r.reason}`)).size).toBe(rows.length);
      expect(rows.every((r) => r.lastSeenAt > r.firstSeenAt)).toBe(true); // seen again on every pass, first seen once
    }
  });

  it('lists the open PRs of both platforms together, each carrying its source', async () => {
    await pass(ghWorld);
    await pass(adoWorld);
    const list = await cache.list({ state: 'open' });
    expect(new Set(list.map((p) => p.sourceId))).toEqual(new Set([ghWorld.ref.sourceId, adoWorld.ref.sourceId]));
    expect(list.every((p) => p.state === 'open')).toBe(true);
    const source = createSqliteSourceStore({ db });
    const platforms = await Promise.all(list.map(async (p) => (await source.get(p.sourceId))?.platform));
    expect(new Set(platforms)).toEqual(new Set(['github', 'ado']));
  });
});
