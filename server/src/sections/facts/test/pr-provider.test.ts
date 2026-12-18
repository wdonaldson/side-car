import type { Criterion, PrKey, Principal, PullRequestDetail, ScopeRef, SourceRow, ScopeNodeRow, Ulid } from '@prdash/contracts';
import { factProviderContract } from '@prdash/contracts/kits/criteria';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createCriteriaEngine } from '../../criteria/index.js';
import { createPrCache, type PrCache } from '../../sync/index.js';
import { createSqliteInvolvementStore, createSqlitePullRequestStore, createSqliteSourceStore, createUnitOfWork, openMemoryStorage, registerStorageRepositories, type Db } from '../../storage/index.js';
import { createPrFactProvider, PR_PROVIDER_ID } from '../index.js';

// F04 T006 (AC-F04-1.1): the PR's own plain facts as a stratum-0 provider over sync's cache, on both platforms, through the engine.

const T0 = Date.UTC(2026, 11, 16, 12);
const GLOBAL: ScopeRef = { level: 'global', key: 'global' };
const PRINCIPAL: Principal = { id: '01KITKITKITKITKITKITKITKIT' as Ulid, kind: 'local' };
const GH_SRC = 'gh:github.com';
const ADO_SRC = 'ado:dev.azure.com';
const GH = `${GH_SRC}/acme/api#1` as PrKey;
const ADO = `${ADO_SRC}/contoso/Payments/ledger!2` as PrKey;
const PERSON = { platformUserId: 'U_me', login: 'me', kind: 'person' as const };

const sources: SourceRow[] = [
  { id: GH_SRC, ownerId: 'o', platform: 'github', baseUrl: 'https://github.com', edition: 'github.com', displayName: 'GitHub', addedAt: T0, lastDiscoveredAt: T0, access: 'ok' },
  { id: ADO_SRC, ownerId: 'o', platform: 'ado', baseUrl: 'https://dev.azure.com/contoso', edition: 'cloud', displayName: 'Azure DevOps', addedAt: T0, lastDiscoveredAt: T0, access: 'ok' },
];
const node = (sourceId: string, naturalKey: string, level: ScopeNodeRow['level'], parent: string | null, id: string): ScopeNodeRow =>
  ({ naturalKey, sourceId, level, parent, platformId: id, name: naturalKey.split('/').pop() ?? '', defaultBranch: 'main', archived: false, seenAt: T0, access: 'ok' });

function detail(prKey: PrKey, repo: string, number: number, extra: Partial<PullRequestDetail> = {}): PullRequestDetail {
  return {
    prKey, platformId: `PR_${number}`, repo, number, state: 'open', draft: false, title: 'Change', body: '', author: PERSON, baseRef: 'main', headRef: 'f/x', headSha: 'r1',
    createdAt: T0 - 5000, updatedAt: T0 - 1000, labels: [], reviewers: [], threads: [], votes: [], checks: [], policies: [],
    revisions: [{ revisionId: 'r1', kind: 'head-sha', sha: 'r1', pushedAt: T0 - 1000, forcePush: false }], files: [], workItems: [], ...extra,
  };
}

let db: Db;
let cache: PrCache;
const ingest = (sourceId: string, d: PullRequestDetail) => cache.ingest({ sourceId, detail: d });
const factsOf = async (pr: PrKey): Promise<Map<string, unknown>> => {
  const into = new Map<string, unknown>();
  await createPrFactProvider({ prs: cache }).provide(pr, PRINCIPAL, into);
  return into;
};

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
  await ingest(GH_SRC, detail(GH, 'acme/api', 1, {
    labels: ['do-not-merge'], headRef: 'copilot/fix-1', baseRef: 'main', draft: true, author: { platformUserId: 'U_bot', login: 'copilot-swe-agent', kind: 'bot' },
    assignees: [PERSON, { platformUserId: 'U_t', login: 'octocat', kind: 'person' }], commitTrailers: ['Co-Authored-By: Claude <noreply@example.com>', 'Signed-off-by: A B <a@example.com>'],
  }));
  await ingest(ADO_SRC, detail(ADO, 'Payments/ledger', 2, { labels: ['hotfix'], headRef: 'users/me/x' }));
});
afterEach(() => db.close());

factProviderContract('the PR facts provider', () => ({ provider: createPrFactProvider({ prs: cache }), pr: GH }));

const criterion = (id: string, condition: Criterion['when']): Criterion =>
  ({ schemaVersion: '1.0.0', id, kind: 'view', version: 1, label: id, enabled: true, when: condition, then: { section: 'my-queue' } });

describe('the PR facts', () => {
  it('publishes the plain facts of a GitHub PR, the account kind and the assignees by login, the trailers one per line', async () => {
    const f = await factsOf(GH);
    expect(Object.fromEntries(f)).toEqual({
      platform: 'github', repo: 'acme/api', baseBranch: 'main', headBranch: 'copilot/fix-1', labels: ['do-not-merge'], isDraft: true, createdAt: T0 - 5000,
      'author.login': 'copilot-swe-agent', 'author.accountKind': 'bot', assignees: ['me', 'octocat'],
      'commits.trailers': '\nCo-Authored-By: Claude <noreply@example.com>\nSigned-off-by: A B <a@example.com>',
    });
  });

  it('leaves out what the PR does not say: no assignees or trailers read is unknown, not an empty list', async () => {
    const f = await factsOf(ADO);
    expect(f.get('platform')).toBe('ado');
    expect(f.get('repo')).toBe('Payments/ledger');
    expect(f.get('labels')).toEqual(['hotfix']);
    expect(f.has('assignees')).toBe(false);
    expect(f.has('commits.trailers')).toBe(false);
  });

  it('tells "none" from "unknown": an empty list is a known answer', async () => {
    await ingest(GH_SRC, detail(GH, 'acme/api', 1, { assignees: [], commitTrailers: [] }));
    const f = await factsOf(GH);
    expect(f.get('assignees')).toEqual([]);
    expect(f.get('commits.trailers')).toBe('');
  });

  it('gives nothing for a PR the cache does not hold', async () => {
    expect((await factsOf('gh:github.com/acme/api#99' as PrKey)).size).toBe(0);
  });

  it('is a stratum-0 provider that declares exactly the facts it fills, each defined in the catalogue', () => {
    const p = createPrFactProvider({ prs: cache });
    expect(p.id).toBe(PR_PROVIDER_ID);
    expect(p.stratum ?? 0).toBe(0);
    expect(p.facts.map((d) => d.id).sort()).toEqual([
      'assignees', 'author.accountKind', 'author.login', 'baseBranch', 'commits.trailers', 'createdAt', 'headBranch', 'isDraft', 'labels', 'platform', 'repo',
    ]);
  });

  it('lets a criterion read them through the engine: a branch prefix, a label, a trailer, and unknown where nothing was read', async () => {
    const e = createCriteriaEngine({
      providers: [createPrFactProvider({ prs: cache })],
      criteria: () => [
        criterion('view.branch', { fact: 'headBranch', op: 'glob', value: ['copilot/*'] }),
        criterion('view.label', { fact: 'labels', op: 'containsAny', value: ['do-not-merge'] }),
        criterion('view.trailer', { fact: 'commits.trailers', op: 'containsAny', value: ['Co-Authored-By: Claude'] }),
      ],
    });
    const gh = await e.buildSnapshot(GH, PRINCIPAL, GLOBAL, T0);
    expect(e.evaluateSync('view', gh).map((r) => [r.id, r.result])).toEqual([['view.branch', true], ['view.label', true], ['view.trailer', true]]);
    const ado = await e.buildSnapshot(ADO, PRINCIPAL, GLOBAL, T0);
    expect(e.evaluateSync('view', ado).map((r) => [r.id, r.result])).toEqual([['view.branch', false], ['view.label', false], ['view.trailer', 'unknown']]);
  });
});
