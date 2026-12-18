import type { Check, PolicyRequirement, PrKey, Principal, PullRequestDetail, ScopeRef, Ulid, Vote } from '@prdash/contracts';
import { factProviderContract } from '@prdash/contracts/kits/criteria';
import { describe, expect, it } from 'vitest';
import { FACT_CATALOGUE, createCriteriaEngine } from '../../criteria/index.js';
import { READINESS_FACT_IDS, READINESS_PROVIDER_ID, createContentFactProvider, createFileFactProvider, createReadinessFactProvider } from '../index.js';

// F05 T007, AC-F05-1.1 (FR-009): the `facts.readiness` provider fills the catalogue facts from `readinessOf`, on both platforms; a fact the
// readiness does not know, and a PR the cache does not hold, read `unknown` and never false, 0 or none.

const T = Date.UTC(2026, 11, 17, 12);
const GLOBAL: ScopeRef = { level: 'global', key: 'global' };
const PRINCIPAL: Principal = { id: '01KITKITKITKITKITKITKITKIT' as Ulid, kind: 'local' };
const GH = 'gh:github.com/acme/api#7' as PrKey;
const ADO = 'ado:dev.azure.com/contoso/Billing/ledger!7' as PrKey;
const person = { platformUserId: 'U_author', login: 'sam', kind: 'person' as const };

function pr(over: Partial<PullRequestDetail> = {}, ado = false): PullRequestDetail {
  return {
    prKey: ado ? ADO : GH, platformId: 'p7', repo: ado ? 'Billing/ledger' : 'acme/api', number: 7, state: 'open', draft: false, title: 'A change', body: '', author: person,
    baseRef: 'main', headRef: 'topic', headSha: 'h2', createdAt: T - 1000, updatedAt: T, mergeable: 'mergeable', labels: [],
    reviewers: [], threads: [], votes: [], checks: [], policies: [], revisions: [{ revisionId: 'h2', kind: 'head-sha', sha: 'h2', pushedAt: T - 500, forcePush: false }],
    files: [], workItems: [], mergeRules: { state: 'read' }, ...over,
  };
}
const check = (name: string, state: Check['state'], required: boolean): Check => ({ name, state, required, revisionId: 'h2' });
const vote = (ref: string, value: Vote['value']): Vote => ({ reviewerRef: ref, value, platformValue: value, votedAt: T - 100, stale: false });
const minReviewers = (n: number): PolicyRequirement => ({ name: 'min', kind: 'min-reviewers', state: 'satisfied', blocking: true, approvalsRequired: n });

const held = (...details: PullRequestDetail[]) => ({ get: (key: PrKey) => Promise.resolve(details.find((d) => d.prKey === key) === undefined ? undefined : { detail: details.find((d) => d.prKey === key) as PullRequestDetail, sourceId: 's', scopeKey: 'k', fetchedAt: T, staleSince: null }) });
const factsOf = async (d: PullRequestDetail): Promise<Map<string, unknown>> => {
  const into = new Map<string, unknown>();
  await createReadinessFactProvider({ prs: held(d) }).provide(d.prKey, PRINCIPAL, into);
  return into;
};

factProviderContract('the readiness facts provider', () => ({ provider: createReadinessFactProvider({ prs: held(pr()) }), pr: GH }));

describe('the readiness facts', () => {
  it('fills each fact from the platform rules for a ready GitHub PR', async () => {
    const f = await factsOf(pr({ checks: [check('build', 'success', true), check('lint', 'failure', false)], policies: [minReviewers(2)], votes: [vote('R1', 'approved'), vote('R2', 'approved')] }));
    expect(Object.fromEntries(f)).toEqual({
      'readiness.ready': true, 'readiness.conflict': false, 'readiness.mergeable': true, 'checks.required': 'passing', 'checks.failingNames': [],
      'approvals.count': 2, 'approvals.required': 2, 'approvals.remaining': 0, 'approvals.changesRequested': false, 'workItem.linked': false,
    });
  });

  it('names the failing required checks only, and says failing, pending or none', async () => {
    expect((await factsOf(pr({ checks: [check('build', 'failure', true), check('test', 'success', true), check('lint', 'failure', false)] }))).get('checks.failingNames')).toEqual(['build']);
    expect((await factsOf(pr({ checks: [check('build', 'failure', true)] }))).get('checks.required')).toBe('failing');
    expect((await factsOf(pr({ checks: [check('build', 'pending', true)] }))).get('checks.required')).toBe('pending');
    // Nothing is required: not "passing", and an optional failure does not change it.
    expect((await factsOf(pr({ checks: [check('lint', 'failure', false)] }))).get('checks.required')).toBe('none');
  });

  it('counts what is still needed, and flags changes requested', async () => {
    const f = await factsOf(pr({ policies: [minReviewers(2)], votes: [vote('R1', 'approved'), vote('R2', 'changes-requested')] }));
    expect([f.get('approvals.count'), f.get('approvals.required'), f.get('approvals.remaining'), f.get('approvals.changesRequested'), f.get('readiness.ready')]).toEqual([1, 2, 1, true, false]);
  });

  it('leaves a fact out when the rules were not read, so it reads unknown and never none, 0 or ready', async () => {
    const { mergeRules: _gone, ...unread } = pr({ checks: [check('build', 'success', true)], votes: [vote('R1', 'approved')] });
    void _gone;
    const f = await factsOf(unread as PullRequestDetail);
    for (const id of ['checks.required', 'checks.failingNames', 'approvals.required', 'approvals.remaining', 'readiness.ready']) expect(f.has(id), id).toBe(false);
    // What the PR itself says is still known.
    expect([f.get('approvals.count'), f.get('readiness.conflict'), f.get('readiness.mergeable')]).toEqual([1, false, true]);
    const e = createCriteriaEngine({ providers: [createReadinessFactProvider({ prs: held(unread as PullRequestDetail) })] });
    const s = await e.buildSnapshot(GH, PRINCIPAL, GLOBAL, T);
    expect([s.get('readiness.ready'), s.get('checks.required'), s.get('approvals.required')]).toEqual(['unknown', 'unknown', 'unknown']);
  });

  it('gives a conflict, and leaves mergeable out while the platform has not computed it', async () => {
    const f = await factsOf(pr({ mergeable: 'conflicting' }));
    expect([f.get('readiness.conflict'), f.get('readiness.mergeable'), f.get('readiness.ready')]).toEqual([true, false, false]);
    expect((await factsOf(pr({ mergeable: 'unknown' }))).has('readiness.mergeable')).toBe(false);
  });

  it('gives the same kinds of answer for an Azure DevOps PR', async () => {
    const f = await factsOf(pr({ policies: [minReviewers(1)], votes: [vote('R1', 'approved')], checks: [check('Build', 'success', true)] }, true));
    expect([f.get('readiness.ready'), f.get('checks.required'), f.get('approvals.remaining')]).toEqual([true, 'passing', 0]);
  });

  it('gives nothing for a PR the cache does not hold, so every fact reads unknown and not "not ready"', async () => {
    const e = createCriteriaEngine({ providers: [createReadinessFactProvider({ prs: held() })] });
    const s = await e.buildSnapshot('gh:github.com/acme/api#99' as PrKey, PRINCIPAL, GLOBAL, T);
    for (const id of READINESS_FACT_IDS) expect(s.get(id), id).toBe('unknown');
  });

  it('is the only provider of its facts: registering it beside the file and content providers does not clash, and a second claim throws', () => {
    const prs = held(pr());
    const blobs = { read: () => Promise.resolve(undefined) };
    const providers = [createFileFactProvider({ prs }), createContentFactProvider({ prs, blobs }), createReadinessFactProvider({ prs })];
    const e = createCriteriaEngine({ providers });
    expect(e.providers().map((p) => p.id)).toContain(READINESS_PROVIDER_ID);
    for (const id of READINESS_FACT_IDS) expect(e.unavailable().has(id), id).toBe(false);
    const again = { ...createReadinessFactProvider({ prs }), id: 'someone.else' };
    expect(() => createCriteriaEngine({ providers: [...providers, again] })).toThrow(/already provided by "facts.readiness"/);
    expect(READINESS_FACT_IDS.every((id) => FACT_CATALOGUE.some((f) => f.id === id))).toBe(true);
  });
});
