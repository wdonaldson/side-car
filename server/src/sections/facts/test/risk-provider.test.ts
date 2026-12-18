import type { Criterion, PrKey, Principal, PullRequestDetail, ScopeRef, SourceRow, ScopeNodeRow, Ulid } from '@prdash/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createCriteriaEngine, loadBuiltinPack } from '../../criteria/index.js';
import { createPrCache, type PrCache } from '../../sync/index.js';
import { createSqliteInvolvementStore, createSqlitePullRequestStore, createSqliteSourceStore, createUnitOfWork, openMemoryStorage, registerStorageRepositories, type Db } from '../../storage/index.js';
import { createContentFactProvider, createCriteriaMemo, createFileFactProvider, createPrFactProvider, createProvenanceFactProvider, createRiskFactProvider, RISK_PROVIDER_ID } from '../index.js';

// F04 T012 (AC-F04-3.1, D1): the risk tier, the rule and the path it matched on, through the engine over the built-in pack on both
// platforms. The facts are derived on read: nothing is stored per PR.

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
});
afterEach(() => db.close());

const RULES = loadBuiltinPack().criteria.filter((c) => c.kind === 'risk-tier');
const rule = (id: string): Criterion => RULES.find((c) => c.id === id) as Criterion;
type Blobs = Parameters<typeof createContentFactProvider>[0]['blobs'];
/** Blobs the content check can read: no manifest changed, so the content facts are known. */
const READABLE: Blobs = { read: (prKey) => Promise.resolve({ prKey, headSha: '', complete: true, files: [] }) };
/** Blobs that could not be read at all: the content facts the paths alone do not decide are unknown. */
const UNREADABLE: Blobs = { read: () => Promise.resolve(undefined) };

const engineOver = (blobs: Blobs, criteria: (scope: ScopeRef) => readonly Criterion[] = () => RULES) =>
  createCriteriaEngine({
    providers: [
      createPrFactProvider({ prs: cache }),
      createFileFactProvider({ prs: cache }),
      createContentFactProvider({ prs: cache, blobs }),
      createRiskFactProvider({ prs: cache, criteria: (scope) => Promise.resolve(criteria(scope)), now: () => T0 }),
    ],
  });
const riskOf = async (pr: PrKey, blobs: Blobs = READABLE, criteria?: (scope: ScopeRef) => readonly Criterion[]) => {
  const s = await engineOver(blobs, criteria).buildSnapshot(pr, PRINCIPAL, GLOBAL, T0);
  return { tier: s.get('risk.tier'), rule: s.get('risk.ruleMatched'), path: s.get('risk.matchedPath') };
};
const file = (path: string, revisionId = 'r1'): PullRequestDetail['files'][number] => ({ path, status: 'modified', additions: 1, deletions: 1, revisionId });
const ghFiles = (...paths: string[]) => ingest(GH_SRC, detail(GH, 'acme/api', 1, { files: paths.map((p) => file(p)) }));
const adoFiles = (...paths: string[]) => ingest(ADO_SRC, detail(ADO, 'Payments/ledger', 2, { files: paths.map((p) => file(p)) }));

describe('@AC-F04-3.1 the risk facts', () => {
  it('is high for a sensitive path, with the rule and the path it matched', async () => {
    await ghFiles('docs/guide.md', 'src/payments/ledger.ts', 'src/auth/token.ts');
    expect(await riskOf(GH)).toEqual({ tier: 'high', rule: 'risk.high', path: 'src/payments/ledger.ts' });
  });

  it('is high for a CI configuration change, and names the workflow path the rule\'s path condition also matched', async () => {
    await ghFiles('src/a.ts', '.github/workflows/ci.yml');
    expect(await riskOf(GH)).toEqual({ tier: 'high', rule: 'risk.high', path: '.github/workflows/ci.yml' });
  });

  it('@AC-F04-3.1 names no path when the rule matched on content alone, and never invents one', async () => {
    // A CI file of a platform whose pipeline file no path glob names: the content rule matches, and there is no path to show.
    await adoFiles('azure-pipelines.yml');
    const risk = await riskOf(ADO);
    expect(risk).toMatchObject({ tier: 'high', rule: 'risk.high' });
    expect(risk.path).toBe('unknown');
  });

  it('@AC-F04-3.1 takes the path from another rule at the same tier that matched on a path, when the first rule at that tier matched on content', async () => {
    const content = { ...rule('risk.high'), id: 'risk.ci', when: { fact: 'content.ciConfigChanged', op: 'eq', value: true } } as Criterion;
    const byPath = { ...rule('risk.high'), id: 'risk.paths', when: { anyFile: { fact: 'file.path', op: 'glob', value: ['**/payments/**'] } } } as Criterion;
    await ghFiles('src/payments/ledger.ts', '.github/workflows/ci.yml');
    expect(await riskOf(GH, READABLE, () => [content, byPath, rule('risk.medium')])).toEqual({ tier: 'high', rule: 'risk.ci', path: 'src/payments/ledger.ts' });
  });

  it('is medium for source only and low for docs only, on both platforms', async () => {
    await ghFiles('src/a.ts');
    expect(await riskOf(GH)).toMatchObject({ tier: 'medium', rule: 'risk.medium' });
    await ghFiles('docs/guide.md', 'README.md');
    expect(await riskOf(GH)).toMatchObject({ tier: 'low', rule: 'risk.low' });
    await adoFiles('src/Ledger.Web/Controller.cs');
    expect(await riskOf(ADO)).toMatchObject({ tier: 'medium', rule: 'risk.medium' });
    await adoFiles('docs/guide.md');
    expect(await riskOf(ADO)).toMatchObject({ tier: 'low', rule: 'risk.low' });
  });

  it('takes the highest matching tier whatever the order of the rules: a low rule listed first does not lower it (D1)', async () => {
    await ghFiles('docs/guide.md', 'src/payments/ledger.ts');
    const everything = { ...rule('risk.low'), id: 'risk.everything', when: { allFiles: { fact: 'file.path', op: 'glob', value: ['**'] } } } as unknown as Criterion;
    const high = rule('risk.high');
    const got = await riskOf(GH, READABLE, () => [everything, high]);
    expect(got).toMatchObject({ tier: 'high', rule: 'risk.high', path: 'src/payments/ledger.ts' });
  });

  it('is unknown, not low, when no rule applies or none is enabled', async () => {
    await ghFiles('src/a.ts');
    expect(await riskOf(GH, READABLE, () => [])).toEqual({ tier: 'unknown', rule: 'unknown', path: 'unknown' });
    expect(await riskOf(GH, READABLE, () => RULES.map((c) => ({ ...c, enabled: false })))).toMatchObject({ tier: 'unknown' });
    const none = RULES.map((c) => ({ ...c, when: { fact: 'size.files', op: 'eq', value: -1 } }) as unknown as Criterion);
    expect((await riskOf(GH, READABLE, () => none)).tier).toBe('unknown');
  });

  it('is unknown when a higher rule could not be judged: docs only, but the content check could not read', async () => {
    await ghFiles('docs/guide.md');
    const got = await riskOf(GH, UNREADABLE);
    expect(got.tier).toBe('unknown');
    expect(got.rule).toBe('unknown');
  });

  it('keeps the tier a path rule gives even when the content could not be read, since it is already the highest', async () => {
    await ghFiles('src/auth/token.ts');
    expect(await riskOf(GH, UNREADABLE)).toMatchObject({ tier: 'high', rule: 'risk.high', path: 'src/auth/token.ts' });
  });

  it('follows the rules in force at the PR scope: an override at the repo changes the tier and the rule', async () => {
    await ghFiles('src/payments/ledger.ts');
    const relaxed = RULES.map((c) => (c.id === 'risk.high' ? { ...c, enabled: false } : c));
    const at = (scope: ScopeRef) => (scope.key === `${GH_SRC}/acme/api` ? relaxed : RULES);
    expect(await riskOf(GH, READABLE, at)).toMatchObject({ tier: 'medium', rule: 'risk.medium' });
    expect(await riskOf(GH, READABLE)).toMatchObject({ tier: 'high', rule: 'risk.high' });
  });

  it('names the path a changed file has, and gives nothing for a PR the cache does not hold', async () => {
    await ghFiles('src/payments/renamed.ts');
    expect((await riskOf(GH)).path).toBe('src/payments/renamed.ts');
    expect((await riskOf('gh:github.com/acme/api#99' as PrKey)).tier).toBe('unknown');
  });

  it('reads the criteria once per scope for a run of snapshot builds across both providers, and again after a change (T024)', async () => {
    await ghFiles('src/payments/ledger.ts');
    await adoFiles('docs/guide.md');
    const asked: string[] = [];
    const memo = createCriteriaMemo({ source: (scope) => (asked.push(scope.key), Promise.resolve(scope.key.startsWith('gh:') ? [...RULES, ...loadBuiltinPack().criteria.filter((c) => c.kind === 'agent-detector')] : RULES)) });
    const engine = createCriteriaEngine({
      providers: [
        createPrFactProvider({ prs: cache }), createFileFactProvider({ prs: cache }), createContentFactProvider({ prs: cache, blobs: READABLE }),
        createProvenanceFactProvider({ prs: cache, criteria: memo.list }), createRiskFactProvider({ prs: cache, criteria: memo.list }),
      ],
    });
    for (let i = 0; i < 10; i++) {
      await engine.buildSnapshot(GH, PRINCIPAL, GLOBAL, T0);
      await engine.buildSnapshot(ADO, PRINCIPAL, GLOBAL, T0);
    }
    expect(asked.sort()).toEqual([`${ADO_SRC}/contoso/Payments/ledger`, `${GH_SRC}/acme/api`]);
    memo.clear();
    await engine.buildSnapshot(GH, PRINCIPAL, GLOBAL, T0);
    expect(asked).toHaveLength(3);
  });

  it('declares a stratum-2 provider over exactly its three facts', () => {
    const p = createRiskFactProvider({ prs: cache, criteria: () => Promise.resolve([]) });
    expect([p.id, p.stratum]).toEqual([RISK_PROVIDER_ID, 2]);
    expect(p.facts.map((f) => f.id).sort()).toEqual(['risk.matchedPath', 'risk.ruleMatched', 'risk.tier']);
  });
});
