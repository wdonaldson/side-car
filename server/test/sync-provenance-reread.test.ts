/* eslint-disable @typescript-eslint/no-explicit-any */
import { Secret, createLoggerFactory, memoryDestination } from '@prdash/core';
import { createMockAdo, type MockAdo } from '@prdash/mock-ado';
import { loadScenario } from '@prdash/mock-shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAdoConnector } from '../src/sections/connectors/index.js';
import {
  createSqliteInvolvementStore, createSqlitePullRequestStore, createSqliteSourceIdentityStore, createSqliteSourceStore, createSqliteSyncStateStore, createUnitOfWork, openMemoryStorage, registerStorageRepositories, type Db,
} from '../src/sections/storage/index.js';
import { adoPlatform, createCycle, createPrCache, createSourcesService, githubPlatform } from '../src/sections/sync/index.js';

// F04 T003 (#49): PRs cached before the assignees and commit trailers were kept hold NULL for both, so both facts are unknown until the PR
// is read again. A source with no `provenance` cursor row is read in full once, whatever the changes cursor says, so the installed app
// does not wait for each PR to change; the row is written when that read finishes, and the next poll reads nothing more. The same
// way the `store-failures` row did it for #592. Run against the mock Azure DevOps with the real connector, cycle and cache.

const T0 = Date.UTC(2026, 2, 2, 10);
const POLL = 5 * 60_000;
const PRS = [2001, 2002, 2003];

let ado: MockAdo;
let db: Db;
let now: number;
let sourceId: string;
let cycle: ReturnType<typeof createCycle>;

beforeEach(async () => {
  now = T0;
  const scenario = JSON.parse(JSON.stringify(loadScenario('default'))) as any;
  ado = await createMockAdo({ scenario, flavor: 'services', logDestination: memoryDestination() });
  const url = await ado.listen(0);
  db = openMemoryStorage();
  let n = 0;
  const ulid = (): never => `ULID${String(++n).padStart(8, '0')}` as never;
  const registry = createUnitOfWork(db);
  registerStorageRepositories(registry, { now: () => now, ulid, localDay: () => '2026-03-02' });
  const connectors = { list: () => [createAdoConnector({ logs: createLoggerFactory({ destination: memoryDestination(), level: 'debug' }), now: () => now })] };
  const credentials = { tokenSource: () => ({ getToken: () => Promise.resolve(new Secret('mock-ado-pat-tomas')) }) };
  const sources = createSqliteSourceStore({ db });
  const identities = createSqliteSourceIdentityStore({ db });
  const service = createSourcesService({ stores: { sources, identities }, unitOfWork: registry.forSection('sync'), connectors, platforms: [githubPlatform, adoPlatform], credentials, ownerId: 'owner-1', now: () => now });
  const cache = createPrCache({ unitOfWork: registry.unitOfWork(), stores: { pullRequests: createSqlitePullRequestStore({ db, now: () => now }), involvement: createSqliteInvolvementStore({ db }) }, now: () => now });
  cycle = createCycle({
    stores: { sources, identities, state: createSqliteSyncStateStore({ db }) }, unitOfWork: registry.unitOfWork(), cache, connectors, credentials,
    excluded: () => Promise.resolve(false), reservePercent: () => Promise.resolve(5), concurrency: 1, fullRefreshEvery: () => Promise.resolve(1_000), now: () => now, ulid,
  });
  sourceId = (await service.add({ platform: 'ado', edition: 'ado-services', url: `${url}/contoso` })).source.id;
});
afterEach(async () => {
  await ado.close();
  db.close();
});

const poll = async (): Promise<any> => cycle.run(sourceId, { trigger: 'scheduled', signal: new AbortController().signal } as any);
const next = async (): Promise<any> => { now += POLL; return poll(); };
const asked = (id: number): number => ado.requestLog.list().filter((r: any) => new RegExp(`/pullrequests/${id}(\\?|$)`, 'i').test(String(r.path))).length;
const rows = (): string[] => (db.prepare("SELECT kind FROM sync_cursor WHERE source_id = ? ORDER BY kind").all(sourceId) as { kind: string }[]).map((r) => r.kind);

describe('the one-time provenance re-read', () => {
  it('writes the provenance cursor row once the first read of a source has finished', async () => {
    expect(rows()).toEqual([]);
    expect((await poll()).state).toBe('ok');
    expect(rows()).toContain('provenance');
  });

  it('reads the open PRs again, once, for a source cached before the columns, and not at the poll after', async () => {
    await poll();
    await next();
    const before = PRS.map(asked);
    await next();
    expect(PRS.map(asked), 'nothing changed: not read again').toEqual(before);
    // What the previous version left: PRs cached, the changes cursor ahead of everything, and no provenance row.
    db.prepare("DELETE FROM sync_cursor WHERE kind = 'provenance'").run();
    db.prepare("UPDATE sync_cursor SET cursor_at = ? WHERE kind = 'changes'").run(now + 60_000);
    expect((await next()).state).toBe('ok');
    for (const [i, id] of PRS.entries()) expect(asked(id), `PR ${id}`).toBeGreaterThan(before[i] as number);
    expect(rows()).toContain('provenance');
    const after = PRS.map(asked);
    await next();
    expect(PRS.map(asked), 'once').toEqual(after);
  });

  it('does not write the row for a read that stopped early, so the next poll goes on', async () => {
    await poll();
    db.prepare("DELETE FROM sync_cursor WHERE kind = 'provenance'").run();
    db.prepare("UPDATE sync_cursor SET cursor_at = ? WHERE kind = 'changes'").run(now + 60_000);
    // The platform goes away: the cycle cannot list.
    await ado.close();
    now += POLL;
    const failed = await poll().catch((e: unknown) => e);
    expect(rows()).not.toContain('provenance');
    expect(failed).toBeDefined();
  });
});
