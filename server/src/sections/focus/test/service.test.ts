import type { Criterion, FactProvider, FocusStateStore, Principal, ScopeRef, Ulid } from '@prdash/contracts';
import { EXTENSION_CONTRACT_VERSION } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { FACT_CATALOGUE, createCriteriaEngine } from '../../criteria/index.js';
import { createMemoryFocusStateStore } from '../adapters/memory-focus-state-store.js';
import { createFocusService, type FocusServiceDeps } from '../app/service.js';
import { FOCUS_DEFAULTS } from '../app/settings.js';
import type { FocusCandidate } from '../domain/candidates.js';

// T009 (AC-F03-1.1, 1.9, FR-021, FR-022, FR-015): the service over the real criteria engine and small fakes. Membership is the criteria's;
// a fact nobody knows leaves a PR out and says why; drafts are hidden unless the queue lists them; a read changes nothing. Fictional data.

const NOW = 1_000_000_000;
const HOUR = 3_600_000;
const WHO: Principal = { id: 'owner-1' as Ulid, kind: 'local' };
const repoScope = (prKey: string): ScopeRef => ({ level: 'repo', key: prKey.replace(/#\d+$/, '') });

const pr = (n: number, over: Partial<FocusCandidate> = {}): FocusCandidate => ({
  prKey: `gh:contoso/payments#${n}`, source: 'github', org: 'contoso', repo: 'contoso/payments', number: n, title: `Change ${n}`, url: `https://github.example/contoso/payments/pull/${n}`,
  author: { kind: 'human', name: 'Riley Quinn' }, waitHours: 5, p75Hours: 24, p75From: 'team', size: { added: 10, deleted: 2, files: 1, budget: 400 }, risk: 'low', riskFrom: 'docs/**',
  ai: { state: 'not-run' }, checks: 'pass', approvals: { have: 0, need: 1 }, openThreads: 0, conflict: false, newCommits: 0, repliesWaiting: 0, score: 100 - n, factors: [],
  facts: { requestedMe: false, requestedTeam: false, lastPushAt: 0, mentionsMe: false, authoredByMe: false }, ...over,
});

const requestedCriterion = (over: Partial<Criterion> = {}): Criterion =>
  ({ schemaVersion: '1.0.0', id: 'view.focus.requested', kind: 'view', version: 1, label: 'Review requested of you', enabled: true, when: { fact: 'reviewers.viewerRequested', op: 'eq', value: true }, then: { section: 'focus.requested', order: 1, sort: 'score' }, ...over }) as Criterion;

/** A provider that says, per PR, whether the viewer was asked; a PR it does not list is unknown, as for a fact nobody has. */
function asked(values: Record<string, boolean>): FactProvider {
  return {
    id: 'asked', contract: 'fact-provider', contractVersion: EXTENSION_CONTRACT_VERSION, facts: FACT_CATALOGUE.filter((f) => f.id === 'reviewers.viewerRequested'),
    async provide(prKey, _who, into) {
      if (prKey in values) into.set('reviewers.viewerRequested', values[prKey]);
    },
  };
}

interface Rig { service: ReturnType<typeof createFocusService>; state: FocusStateStore; changes: string[]; listed: ScopeRef[] }

function rig(records: FocusCandidate[], opts: { values?: Record<string, boolean>; set?: Criterion[]; drafts?: boolean } & Pick<Partial<FocusServiceDeps>, 'alerts' | 'extras' | 'urgency' | 'settings'> = {}): Rig {
  const { values = {}, set = [requestedCriterion()], drafts = false, ...rest } = opts;
  const state = createMemoryFocusStateStore();
  const changes: string[] = [];
  // A read must only look: every method that changes state is noted.
  const watched = new Proxy(state, { get: (t, k: string) => (['snooze', 'unsnooze', 'wake', 'hide', 'unhide', 'expireHides', 'addFollowUp', 'completeFollowUp', 'startAway', 'endAway', 'setAwayBackup', 'markRouted', 'forgetPrs'].includes(k) ? (...a: unknown[]) => { changes.push(k); return (t as never as Record<string, (...x: unknown[]) => unknown>)[k]?.(...a); } : (t as never as Record<string, unknown>)[k]) }) as FocusStateStore;
  const listed: ScopeRef[] = [];
  const engine = createCriteriaEngine({ providers: [asked(values)] });
  const service = createFocusService({
    candidates: { list: () => Promise.resolve(records) },
    showDrafts: () => Promise.resolve(drafts),
    criteria: { list: (scope) => { listed.push(scope); return Promise.resolve(set.map((criterion) => ({ criterion }))); } },
    engine,
    scopeOf: repoScope,
    state: watched,
    settings: () => Promise.resolve(FOCUS_DEFAULTS),
    now: () => NOW,
    ...rest,
  });
  return { service, state, changes, listed };
}

describe('membership is the criteria’s', () => {
  it('lists a PR whose focus.requested criterion is true, with the reason block, and leaves out one where it is false', async () => {
    const a = pr(1), b = pr(2);
    const out = await rig([a, b], { values: { [a.prKey]: true, [b.prKey]: false } }).service.read(WHO);
    expect(out.other.map((c) => c.prKey)).toEqual([a.prKey]);
    expect(out.other[0]?.reasons.map((r) => [r.reason, r.criterionId])).toEqual([['requested', 'view.focus.requested']]);
    expect(out.tiles.find((t) => t.reason === 'requested')?.count).toBe(1);
    expect(out.count).toBe(1);
  });

  it('leaves out a PR whose fact is unknown, counts it as not judged and says which fact (FR-021)', async () => {
    const a = pr(1), c = pr(3);
    const out = await rig([a, c], { values: { [a.prKey]: true } }).service.read(WHO);
    expect(out.other.map((x) => x.prKey)).toEqual([a.prKey]);
    expect(out.leftOut).toEqual([{ reason: 'requested', count: 1, because: expect.stringContaining('not known yet') }]);
    expect(out.leftOut[0]?.because.toLowerCase()).toContain('requested reviewer');
  });

  it('ignores a disabled criterion, a criterion for a section that is not Focus, and any other kind', async () => {
    const a = pr(1);
    const criteria = [
      requestedCriterion({ enabled: false }),
      requestedCriterion({ id: 'view.queue.mine', then: { section: 'my-queue' } }),
      requestedCriterion({ id: 'urgency.x', kind: 'urgency', then: { urgency: 'now' } }),
    ];
    const out = await rig([a], { values: { [a.prKey]: true }, set: criteria }).service.read(WHO);
    expect(out.other).toEqual([]);
    expect(out.leftOut).toEqual([]);
  });

  it('shows a PR with no criteria in force as nothing, not as an error', async () => {
    const out = await rig([pr(1)], { set: [] }).service.read(WHO);
    expect(out.other).toEqual([]);
    expect(out.critical).toEqual([]);
    expect(out.count).toBe(0);
  });

  it('reads the criteria once per repository, however many PRs it holds', async () => {
    const r = rig([pr(1), pr(2), pr(3), pr(4, { prKey: 'gh:contoso/billing#4', repo: 'contoso/billing' })], { values: {} });
    await r.service.read(WHO);
    expect(r.listed.map((s) => s.key).sort()).toEqual(['gh:contoso/billing', 'gh:contoso/payments']);
  });
});

describe('what a block knows', () => {
  it('says "unknown" for every part no port supplied, and uses the detail a port did', async () => {
    const a = pr(1);
    const plain = await rig([a], { values: { [a.prKey]: true } }).service.read(WHO);
    expect(plain.other[0]?.reasons[0]).toMatchObject({ reason: 'requested', detail: { by: 'unknown', at: 'unknown' } });
    const told = await rig([a], { values: { [a.prKey]: true }, extras: () => Promise.resolve({ requested: { by: 'Sam Lee', at: NOW - HOUR, via: 'payments team' } }) }).service.read(WHO);
    expect(told.other[0]?.reasons[0]).toMatchObject({ detail: { by: 'Sam Lee', at: NOW - HOUR, via: 'payments team' } });
  });
});

describe('drafts (FR-022)', () => {
  const draft = pr(1, { draft: true }), open = pr(2);
  const values = { [draft.prKey]: true, [open.prKey]: true };

  it('are left out while the queue hides them, counted and never listed, in no tile and not in the count', async () => {
    const out = await rig([draft, open], { values }).service.read(WHO);
    expect(out.other.map((c) => c.prKey)).toEqual([open.prKey]);
    expect(out.hiddenDrafts).toBe(1);
    expect(out.count).toBe(1);
    expect(out.tiles.find((t) => t.reason === 'requested')?.count).toBe(1);
  });

  it('are listed with the Draft flag while the queue lists them', async () => {
    const out = await rig([draft, open], { values, drafts: true }).service.read(WHO);
    expect(out.other.map((c) => [c.prKey, c.draft])).toEqual([[draft.prKey, true], [open.prKey, false]]);
    expect(out.hiddenDrafts).toBe(0);
  });
});

describe('local state and the system alerts', () => {
  it('takes a snoozed PR out of Other, and hides a system item for its hour (AC-F03-1.3)', async () => {
    const a = pr(1), b = pr(2);
    const alerts = [{ id: 'credential:c1', label: 'The work credential expires in 2 days', level: 'now' as const, link: '#tab=settings&scope=global&stab=credentials' }];
    const r = rig([a, b], { values: { [a.prKey]: true, [b.prKey]: true }, alerts: () => Promise.resolve(alerts) });
    expect((await r.service.read(WHO)).critical.map((c) => (c.kind === 'system' ? c.alertId : c.prKey))).toEqual(['credential:c1']);
    await r.state.snooze({ id: 's1', ownerId: WHO.id, prKey: a.prKey, untilKind: 'for-hours', wakeAt: NOW + 4 * HOUR, baseHeadSha: null, sinceSeq: 0, createdAt: NOW });
    await r.state.hide({ id: 'h1', ownerId: WHO.id, subject: 'alert:credential:c1', untilAt: NOW + HOUR, createdAt: NOW });
    const out = await r.service.read(WHO);
    expect(out.other.map((c) => c.prKey)).toEqual([b.prKey]);
    expect(out.critical).toEqual([]);
    expect(out.count).toBe(1);
  });

  it('answers the same number from count as the page carries', async () => {
    const a = pr(1), b = pr(2);
    const r = rig([a, b], { values: { [a.prKey]: true, [b.prKey]: true }, alerts: () => Promise.resolve([{ id: 'x', label: 'x', level: 'soon', link: '#x' }]) });
    expect(await r.service.count(WHO)).toBe((await r.service.read(WHO)).count);
    expect(await r.service.count(WHO)).toBe(3);
  });

  it('filters Other to one reason and changes no count', async () => {
    const a = pr(1);
    const r = rig([a], { values: { [a.prKey]: true } });
    const all = await r.service.read(WHO);
    const owner = await r.service.read(WHO, { ff: 'owner' });
    expect(owner.other).toEqual([]);
    expect(owner.ff).toBe('owner');
    expect(owner.tiles).toEqual(all.tiles);
    expect(owner.count).toBe(all.count);
  });

  it('reads the warning threshold from the settings', async () => {
    const records = [pr(1), pr(2)];
    const urgent = (): Promise<{ criterionId: string; label: string; level: 'now' }[]> => Promise.resolve([{ criterionId: 'u', label: 'Urgent', level: 'now' }]);
    const low = await rig(records, { urgency: urgent, settings: () => Promise.resolve({ ...FOCUS_DEFAULTS, criticalWarnAt: 1 }) }).service.read(WHO);
    expect(low.warn).toBe(true);
    const high = await rig(records, { urgency: urgent }).service.read(WHO);
    expect(high.warn).toBe(false);
  });
});

describe('a read writes nothing (FR-015)', () => {
  it('only looks at the local state, however the list comes out', async () => {
    const a = pr(1), b = pr(2, { draft: true });
    const r = rig([a, b], { values: { [a.prKey]: true } });
    await r.service.read(WHO);
    await r.service.count(WHO);
    expect(r.changes).toEqual([]);
  });
});
