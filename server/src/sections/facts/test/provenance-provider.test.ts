import type { Criterion, PrKey, Principal, PullRequestDetail, ScopeRef, SourceRow, ScopeNodeRow, Ulid } from '@prdash/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createCriteriaEngine, loadBuiltinPack } from '../../criteria/index.js';
import { createPrCache, type PrCache } from '../../sync/index.js';
import { createSqliteInvolvementStore, createSqlitePullRequestStore, createSqliteSourceStore, createUnitOfWork, openMemoryStorage, registerStorageRepositories, type Db } from '../../storage/index.js';
import { createPrFactProvider, createProvenanceFactProvider, PROVENANCE_PROVIDER_ID } from '../index.js';

// F04 T008 (AC-F04-1.1, AC-F04-2.1): @AC-F04-1.1 author type, agent name and rule, and the accountable human, through the engine on both
// platforms: one PR per detection rule of the built-in pack, and a human PR. The facts are derived on read: no PR is written to.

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

const DETECTORS = loadBuiltinPack().criteria.filter((c) => c.kind === 'agent-detector');
const engineOver = (criteria: readonly Criterion[] = DETECTORS) =>
  createCriteriaEngine({ providers: [createPrFactProvider({ prs: cache }), createProvenanceFactProvider({ prs: cache, criteria: () => Promise.resolve(criteria), now: () => T0 })] });
const factsOf = async (pr: PrKey, criteria?: readonly Criterion[]) => {
  const s = await engineOver(criteria).buildSnapshot(pr, PRINCIPAL, GLOBAL, T0);
  return Object.fromEntries(['author.type', 'author.agentName', 'author.agentRule', 'author.accountableHuman'].map((id) => [id, s.get(id)]));
};
const BOT = { platformUserId: 'U_bot', login: 'copilot-swe-agent[bot]', kind: 'bot' as const };
const ANN = { platformUserId: 'U_ann', login: 'ann', kind: 'person' as const };
const ghPr = (extra: Partial<PullRequestDetail>) => ingest(GH_SRC, detail(GH, 'acme/api', 1, extra));
const adoPr = (extra: Partial<PullRequestDetail>) => ingest(ADO_SRC, detail(ADO, 'Payments/ledger', 2, extra));

describe('@AC-F04-1.1 the provenance facts', () => {
  it('names a bot author by its detector, with the assignee as the accountable human', async () => {
    await ghPr({ author: BOT, assignees: [ANN], commitTrailers: [] });
    expect(await factsOf(GH)).toEqual({ 'author.type': 'agent', 'author.agentName': 'Copilot', 'author.agentRule': 'agent.copilot', 'author.accountableHuman': 'acct:gh:github.com:U_ann' });
  });

  it('names an agent by a commit trailer on a person PR, and the person answers for it', async () => {
    await ghPr({ commitTrailers: ['Co-Authored-By: Claude <noreply@example.com>'], assignees: [] });
    expect(await factsOf(GH)).toEqual({ 'author.type': 'agent', 'author.agentName': 'Claude', 'author.agentRule': 'agent.claude-trailer', 'author.accountableHuman': 'acct:gh:github.com:U_me' });
  });

  it('names an agent by its branch prefix, on Azure DevOps where the owner is the author or none', async () => {
    await adoPr({ headRef: 'codex/fix-1', commitTrailers: [] });
    expect(await factsOf(ADO)).toEqual({ 'author.type': 'agent', 'author.agentName': 'Codex', 'author.agentRule': 'agent.codex-branch', 'author.accountableHuman': 'acct:ado:dev.azure.com:U_me' });
    await adoPr({ headRef: 'codex/fix-1', commitTrailers: [], author: { platformUserId: 'U_sa', login: 'build-svc', kind: 'service' } });
    expect((await factsOf(ADO))['author.accountableHuman']).toBe('');
  });

  it('names an agent by a label, and the higher confidence decides when two rules match', async () => {
    await ghPr({ labels: ['ai-generated'], commitTrailers: [], assignees: [] });
    expect(await factsOf(GH)).toMatchObject({ 'author.type': 'agent', 'author.agentName': 'Agent', 'author.agentRule': 'agent.label' });
    await ghPr({ labels: ['ai-generated'], headRef: 'claude/x', commitTrailers: [], assignees: [] });
    expect(await factsOf(GH)).toMatchObject({ 'author.agentName': 'Claude', 'author.agentRule': 'agent.claude-branch' });
  });

  it('calls a PR human only when a person wrote it and every detector could be judged', async () => {
    await ghPr({ commitTrailers: [], assignees: [] });
    expect(await factsOf(GH)).toEqual({ 'author.type': 'human', 'author.agentName': 'unknown', 'author.agentRule': 'unknown', 'author.accountableHuman': 'unknown' });
    // The trailers were not read (an old cached row): the trailer detector could not be judged, so the PR is not called human.
    await ghPr({});
    expect((await factsOf(GH))['author.type']).toBe('unknown');
  });

  it('says unowned for an agent PR with no person to answer for it, and unknown while the assignees are not read on GitHub', async () => {
    await ghPr({ author: BOT, assignees: [], commitTrailers: [] });
    expect((await factsOf(GH))['author.accountableHuman']).toBe('');
    await ghPr({ author: BOT, commitTrailers: [] });
    expect((await factsOf(GH))['author.accountableHuman']).toBe('unknown');
  });

  it('follows the criteria in force: a disabled detector is not used, and one that cannot be judged is unknown', async () => {
    await ghPr({ headRef: 'claude/x', commitTrailers: [], assignees: [] });
    const off = DETECTORS.map((c) => (c.id === 'agent.claude-branch' ? { ...c, enabled: false } : c));
    expect((await factsOf(GH, off))['author.type']).toBe('human');
    const broken: Criterion = { ...(DETECTORS.find((c) => c.id === 'agent.copilot') as Criterion), id: 'agent.broken', when: { fact: 'nonexistent.fact', op: 'eq', value: 1 } as Criterion['when'] };
    expect((await factsOf(GH, [broken]))['author.type']).toBe('unknown');
  });

  it('uses the directory person when the account is linked to one, the author or an assignee, and the account when it is not', async () => {
    const through = async (personOf: (sourceId: string, a: { platformUserId: string; login: string }) => Promise<string | undefined>) => {
      const p = createProvenanceFactProvider({ prs: cache, criteria: () => Promise.resolve(DETECTORS), personOf });
      const e = createCriteriaEngine({ providers: [createPrFactProvider({ prs: cache }), p] });
      return (await e.buildSnapshot(GH, PRINCIPAL, GLOBAL, T0)).get('author.accountableHuman');
    };
    const linked = (sourceId: string, a: { platformUserId: string }) => Promise.resolve(sourceId === GH_SRC && a.platformUserId === 'U_me' ? 'p-1' : undefined);
    await ghPr({ commitTrailers: ['Co-Authored-By: Claude'], assignees: [] });
    expect(await through(linked)).toBe('p-1');
    expect(await through(() => Promise.resolve(undefined))).toBe('acct:gh:github.com:U_me');
    await ghPr({ author: BOT, assignees: [ANN], commitTrailers: [] });
    expect(await through((_s, a) => Promise.resolve(a.platformUserId === 'U_ann' ? 'p-9' : undefined))).toBe('p-9');
    expect(await through(linked)).toBe('acct:gh:github.com:U_ann');
  });

  it('gives nothing for a PR the cache does not hold, and declares a stratum-1 provider over exactly its four facts', async () => {
    expect((await factsOf('gh:github.com/acme/api#99' as PrKey))['author.type']).toBe('unknown');
    const p = createProvenanceFactProvider({ prs: cache, criteria: () => Promise.resolve([]) });
    expect([p.id, p.stratum]).toEqual([PROVENANCE_PROVIDER_ID, 1]);
    expect(p.facts.map((f) => f.id).sort()).toEqual(['author.accountableHuman', 'author.agentName', 'author.agentRule', 'author.type']);
  });
});
