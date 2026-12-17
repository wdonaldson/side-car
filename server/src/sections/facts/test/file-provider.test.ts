import type { Criterion, PrKey, Principal, PullRequestDetail, ScopeRef, SourceRow, ScopeNodeRow, Ulid } from '@prdash/contracts';
import { factProviderContract } from '@prdash/contracts/kits/criteria';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createCriteriaEngine } from '../../criteria/index.js';
import { createPrCache, type PrCache } from '../../sync/index.js';
import { createSqliteInvolvementStore, createSqlitePullRequestStore, createSqliteSourceStore, createUnitOfWork, openMemoryStorage, registerStorageRepositories, type Db } from '../../storage/index.js';
import { createFileFactProvider, FILE_PROVIDER_ID } from '../index.js';

// F17 T012 (AC-F17-2.1): the file facts as a provider over sync's cache, on both platforms, through the engine.

const T0 = Date.UTC(2026, 11, 16, 12);
const GLOBAL: ScopeRef = { level: 'global', key: 'global' };
const PRINCIPAL: Principal = { id: '01KITKITKITKITKITKITKITKIT' as Ulid, kind: 'local' };
const GH_SRC = 'gh:github.com';
const ADO_SRC = 'ado:dev.azure.com';
const GH = `${GH_SRC}/acme/api#1` as PrKey;
const ADO = `${ADO_SRC}/contoso/Payments/ledger!2` as PrKey;
const ME = { platformUserId: 'U_me', login: 'me', kind: 'person' as const };

const sources: SourceRow[] = [
  { id: GH_SRC, ownerId: 'o', platform: 'github', baseUrl: 'https://github.com', edition: 'github.com', displayName: 'GitHub', addedAt: T0, lastDiscoveredAt: T0, access: 'ok' },
  { id: ADO_SRC, ownerId: 'o', platform: 'ado', baseUrl: 'https://dev.azure.com/contoso', edition: 'cloud', displayName: 'Azure DevOps', addedAt: T0, lastDiscoveredAt: T0, access: 'ok' },
];
const node = (sourceId: string, naturalKey: string, level: ScopeNodeRow['level'], parent: string | null, id: string): ScopeNodeRow =>
  ({ naturalKey, sourceId, level, parent, platformId: id, name: naturalKey.split('/').pop() ?? '', defaultBranch: 'main', archived: false, seenAt: T0, access: 'ok' });

type File = PullRequestDetail['files'][number];
const file = (path: string, revisionId: string, status: File['status'] = 'modified'): File => ({ path, status, additions: 1, deletions: 1, revisionId });
const rev = (revisionId: string, pushedAt: number) => ({ revisionId, kind: 'head-sha' as const, sha: revisionId, pushedAt, forcePush: false });

function detail(prKey: PrKey, repo: string, number: number, files: File[], revisions = [rev('r1', T0 - 1000)]): PullRequestDetail {
  return {
    prKey, platformId: `PR_${number}`, repo, number, state: 'open', draft: false, title: 'Change', body: '', author: ME, baseRef: 'main', headRef: 'f/x', headSha: 'r1',
    createdAt: T0 - 5000, updatedAt: T0 - 1000, labels: [], reviewers: [], threads: [], votes: [], checks: [], policies: [], revisions, files, workItems: [],
  };
}

let db: Db;
let cache: PrCache;

beforeEach(async () => {
  db = openMemoryStorage();
  const registry = createUnitOfWork(db);
  registerStorageRepositories(registry, { now: () => T0, ulid: () => 'ULID' as never, localDay: () => '2026-12-16' });
  const store = createSqliteSourceStore({ db });
  for (const s of sources) await store.put(s);
  await store.putNodes([
    node(GH_SRC, `${GH_SRC}/acme`, 'org', null, 'O1'), node(GH_SRC, `${GH_SRC}/acme/api`, 'repo', `${GH_SRC}/acme`, 'R1'),
    node(ADO_SRC, `${ADO_SRC}/contoso`, 'org', null, 'O2'), node(ADO_SRC, `${ADO_SRC}/contoso/Payments`, 'project', `${ADO_SRC}/contoso`, 'P1'),
    node(ADO_SRC, `${ADO_SRC}/contoso/Payments/ledger`, 'repo', `${ADO_SRC}/contoso/Payments`, 'R2'),
  ]);
  cache = createPrCache({
    unitOfWork: registry.forSection('sync'),
    stores: { pullRequests: createSqlitePullRequestStore({ db, now: () => T0 }), involvement: createSqliteInvolvementStore({ db }) },
    now: () => T0,
  });
  await cache.ingest({ sourceId: GH_SRC, detail: detail(GH, 'acme/api', 1, [file('docs/guide.md', 'r1'), file('README.md', 'r1'), file('src/a.ts', 'r1')]) });
  await cache.ingest({ sourceId: ADO_SRC, detail: detail(ADO, 'contoso/Payments/ledger', 2, [file('/azure-pipelines.yml'.slice(1), '3'), file('src/Ledger.Web/Ledger.Web.csproj', '3')], [rev('2', T0 - 5000), rev('3', T0 - 1000)]) });
});
afterEach(() => db.close());

factProviderContract('the file facts provider', () => ({ provider: createFileFactProvider({ prs: cache }), pr: GH }));

const criterion = (id: string, condition: Criterion['when']): Criterion =>
  ({ schemaVersion: '1.0.0', id, kind: 'view', version: 1, label: id, enabled: true, when: condition, then: { section: 'my-queue' } });

describe('the file facts', () => {
  it('lists the files of a GitHub PR with the kind of each', async () => {
    const into = new Map<string, unknown>();
    await createFileFactProvider({ prs: cache }).provide(GH, PRINCIPAL, into);
    expect(into.get('files')).toEqual([
      { 'file.path': 'docs/guide.md', 'file.kind': 'docs' }, { 'file.path': 'README.md', 'file.kind': 'docs' }, { 'file.path': 'src/a.ts', 'file.kind': 'source' },
    ]);
  });

  it('lists only the files of the latest iteration of an Azure DevOps PR', async () => {
    await cache.ingest({ sourceId: ADO_SRC, detail: detail(ADO, 'contoso/Payments/ledger', 2, [file('src/Ledger.Web/Old.cs', '2'), file('src/Ledger.Web/Ledger.Web.csproj', '3')], [rev('2', T0 - 5000), rev('3', T0 - 1000)]) });
    const into = new Map<string, unknown>();
    await createFileFactProvider({ prs: cache }).provide(ADO, PRINCIPAL, into);
    expect(into.get('files')).toEqual([{ 'file.path': 'src/Ledger.Web/Ledger.Web.csproj', 'file.kind': 'manifest' }]);
  });

  it('gives nothing for a PR the cache does not hold, so its facts read unknown and not "no files"', async () => {
    const e = createCriteriaEngine({ providers: [createFileFactProvider({ prs: cache })] });
    const missing = 'gh:github.com/acme/api#99' as PrKey;
    const s = await e.buildSnapshot(missing, PRINCIPAL, GLOBAL, T0);
    expect(s.get('files')).toBe('unknown');
  });

  it('is owned by one provider and marks the file facts as available to the engine', () => {
    const e = createCriteriaEngine({ providers: [createFileFactProvider({ prs: cache })] });
    expect(e.providers().map((p) => p.id)).toEqual([FILE_PROVIDER_ID]);
    for (const id of ['files', 'file.path', 'file.kind']) expect(e.unavailable().has(id), id).toBe(false);
  });

  it('answers "every file is a doc" for a docs-only PR on GitHub, and not for one with a source file', async () => {
    const e = createCriteriaEngine({
      providers: [createFileFactProvider({ prs: cache })],
      criteria: () => [criterion('view.docs-only', { allFiles: { fact: 'file.kind', op: 'in', value: ['docs', 'test'] } })],
    });
    const gh = await e.buildSnapshot(GH, PRINCIPAL, GLOBAL, T0);
    expect(e.evaluateSync('view', gh)).toEqual([{ id: 'view.docs-only', version: 1, result: false }]);
    await cache.ingest({ sourceId: GH_SRC, detail: detail(GH, 'acme/api', 1, [file('docs/guide.md', 'r1'), file('README.md', 'r1')]) });
    const docs = await e.buildSnapshot(GH, PRINCIPAL, GLOBAL, T0);
    expect(e.evaluateSync('view', docs)).toEqual([{ id: 'view.docs-only', version: 1, result: true }]);
  });

  it('finds a CI config change on an Azure DevOps PR with the path glob', async () => {
    const e = createCriteriaEngine({
      providers: [createFileFactProvider({ prs: cache })],
      criteria: () => [
        criterion('view.ci-touched', { anyFile: { fact: 'file.kind', op: 'eq', value: 'ci-config' } }),
        criterion('view.csproj', { anyFile: { fact: 'file.path', op: 'glob', value: ['**/*.csproj'] } }),
      ],
    });
    const s = await e.buildSnapshot(ADO, PRINCIPAL, GLOBAL, T0);
    expect(e.evaluateSync('view', s).map((r) => [r.id, r.result])).toEqual([['view.ci-touched', true], ['view.csproj', true]]);
  });
});
