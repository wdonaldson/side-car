import type { QueueItem, QueueViewId } from '@prdash/shared';
import { QUEUE_VIEW_IDS } from '@prdash/shared';
import { describe, expect, it } from 'vitest';
import { FAST_PATH_MAX_LINES, builtinViewSet, waitingOnMe, type QueueRecord, type RecordFile, type ReviewFacts } from '../index.js';
import { VIEWS, membership, selectQueue, withReadiness } from './views-support.js';
import { createFixtureQueuePort } from '../index.js';
import { fileKind } from '../../facts/index.js';

// The views as data (F02 T010, US3): each is a label, a group and one predicate; its count is the length of the rows the same
// predicate selects. The predicates are the spec's table "The views".

const PUSH = Date.UTC(2026, 11, 16, 9, 0, 0);
const HOUR = 3_600_000;
const facts = (over: Partial<ReviewFacts> = {}): ReviewFacts => ({ requestedMe: false, requestedTeam: false, lastPushAt: PUSH, mentionsMe: false, authoredByMe: false, ...over });

function record(over: Partial<QueueRecord> & { prKey: string }): QueueRecord {
  return withReadiness({
    source: 'github', org: 'contoso', repo: 'contoso/docs-site', number: 1, title: 'A title', url: 'https://github.example/contoso/docs-site/pull/1',
    author: { kind: 'human', name: 'Riley Quinn' }, waitHours: 5, p75Hours: 24, p75From: 'team', size: { added: 10, deleted: 2, files: 1, budget: 1000 },
    risk: 'medium', riskFrom: 'src/**', ai: { state: 'not-run' }, checks: 'running', approvals: { have: 0, need: 1 }, openThreads: 0, conflict: false,
    newCommits: 0, repliesWaiting: 0, score: 10, factors: [{ label: 'Waiting', points: 10 }], files: [{ path: 'docs/a.md', kind: 'docs', status: 'modified' }], facts: facts(), ...over,});
}

const file = (path: string): RecordFile => ({ path, kind: fileKind(path), status: 'modified' });

const ids = (rows: readonly QueueRecord[], view: QueueViewId): string[] => selectQueue(rows, { view, limit: '500' }).items.map((i) => i.prKey).sort();

describe('a size that is not known (no line counts on the platform, F02 plan D5a)', () => {
  const noCounts = { size: { added: 'unknown', deleted: 'unknown', files: 3, budget: 10 } } as const;

  it('@AC-F02-3.1 is never over the size budget and never in the fast path, whatever the budget', () => {
    const r = record({ prKey: 'ado', ...noCounts, risk: 'low', checks: 'pass', conflict: false });
    expect(VIEWS.big.matches(r)).toBe(false);
    expect(VIEWS.fast.matches(r)).toBe(false);
    // The same PR with known counts is judged as before.
    expect(VIEWS.fast.matches(record({ prKey: 'gh', size: { added: 5, deleted: 5, files: 3, budget: 10 }, risk: 'low', checks: 'pass', conflict: false }))).toBe(true);
  });

  it('@AC-F02-3.1 says how many it left out of Over size budget and of the fast path, and why', () => {
    const rows = [record({ prKey: 'ado', ...noCounts, risk: 'low', checks: 'pass', conflict: false })];
    const views = selectQueue(rows, { view: 'big' }).views;
    expect(views.find((v) => v.id === 'big')?.hint).toContain('1 open PR is not judged: their size is not known: the platform gives no line counts');
    expect(views.find((v) => v.id === 'fast')?.hint).toContain('no line counts to size them by');
  });
});

describe('Waiting on me (the owner\'s decision 2)', () => {
  it('@AC-F02-3.1 is a requested reviewer, or a team I am in, who has not responded since the last push', () => {
    expect(waitingOnMe(facts({ requestedMe: true }))).toBe(true);
    expect(waitingOnMe(facts({ requestedTeam: true }))).toBe(true);
    expect(waitingOnMe(facts())).toBe(false);
  });

  it('@AC-F02-3.1 stops once I have responded after the last push, and comes back after a push or a re-request', () => {
    const asked = { requestedMe: true };
    expect(waitingOnMe(facts({ ...asked, myLastResponseAt: PUSH - HOUR }))).toBe(true);
    expect(waitingOnMe(facts({ ...asked, myLastResponseAt: PUSH + HOUR }))).toBe(false);
    expect(waitingOnMe(facts({ ...asked, myLastResponseAt: PUSH + HOUR, lastPushAt: PUSH + 2 * HOUR }))).toBe(true);
    expect(waitingOnMe(facts({ ...asked, myLastResponseAt: PUSH + HOUR, reRequestedAt: PUSH + 2 * HOUR }))).toBe(true);
    expect(waitingOnMe(facts({ ...asked, myLastResponseAt: PUSH + 3 * HOUR, reRequestedAt: PUSH + 2 * HOUR }))).toBe(false);
  });

  it('@AC-F02-3.1 leaves mentions and unanswered replies to "Replies waiting on me"', () => {
    const mention = record({ prKey: 'm', facts: facts({ mentionsMe: true }) });
    const reply = record({ prKey: 'r', repliesWaiting: 1 });
    expect(membership(mention)).toContain('convo');
    expect(membership(mention)).not.toContain('mine');
    expect(membership(reply)).toContain('convo');
    expect(membership(reply)).not.toContain('mine');
  });
});

describe('every other predicate, as the spec\'s table says', () => {
  const at = (view: QueueViewId, r: QueueRecord): boolean => membership(r).includes(view);

  it('@AC-F02-3.1 My queue', () => {
    expect(at('raised', record({ prKey: 'a', ai: { state: 'findings', high: 0, medium: 1, low: 0, raised: true } }))).toBe(true);
    expect(at('raised', record({ prKey: 'a', ai: { state: 'findings', high: 0, medium: 1, low: 0, raised: false } }))).toBe(false);
    expect(at('raised', record({ prKey: 'a', ai: { state: 'none' } }))).toBe(false);
    expect(at('team', record({ prKey: 'a', facts: facts({ requestedTeam: true }) }))).toBe(true);
    expect(at('team', record({ prKey: 'a', facts: facts({ requestedMe: true }) }))).toBe(false);
    const mine = facts({ authoredByMe: true });
    expect(at('authored', record({ prKey: 'a', facts: mine, openThreads: 1 }))).toBe(true);
    expect(at('authored', record({ prKey: 'a', facts: mine, checks: 'fail' }))).toBe(true);
    expect(at('authored', record({ prKey: 'a', facts: mine, conflict: true }))).toBe(true);
    expect(at('authored', record({ prKey: 'a', facts: mine, checks: 'pass' }))).toBe(false);
    expect(at('authored', record({ prKey: 'a', openThreads: 3 }))).toBe(false);
  });

  it('@AC-F02-3.1 the low-risk fast path is low risk with green checks, small, and never lowered by AI', () => {
    const low = { checks: 'pass' as const };
    expect(at('fast', record({ prKey: 'a', ...low }))).toBe(true);
    // The tier is the risk-tier criteria's over the changed files: a source file makes it medium, and a docs file under a sensitive path high.
    expect(at('fast', record({ prKey: 'a', ...low, files: [file('src/a.ts')] }))).toBe(false);
    expect(at('fast', record({ prKey: 'a', ...low, files: [file('auth/README.md')] }))).toBe(false);
    expect(at('fast', record({ prKey: 'a', ...low, checks: 'fail' }))).toBe(false);
    expect(at('fast', record({ prKey: 'a', ...low, conflict: true }))).toBe(false);
    expect(at('fast', record({ prKey: 'a', ...low, size: { added: FAST_PATH_MAX_LINES, deleted: 0, files: 2, budget: 1000 } }))).toBe(false);
    // A clean AI review does not make a source change low risk.
    expect(at('fast', record({ prKey: 'a', checks: 'pass', ai: { state: 'none' }, files: [file('src/a.ts')] }))).toBe(false);
  });

  it('@AC-F17-1.1 the fast path reads the kinds of the changed files: docs, test and lockfile only, and a PR whose files are not known is not judged, never put on it', () => {
    const low = { checks: 'pass' as const };
    expect(at('fast', record({ prKey: 'a', ...low, files: [file('docs/a.md'), file('tests/a.test.ts'), file('package-lock.json')] }))).toBe(true);
    expect(at('fast', record({ prKey: 'a', ...low, files: [file('docs/a.md'), file('src/a.ts')] }))).toBe(false);
    expect(at('fast', record({ prKey: 'a', ...low, files: [file('package-lock.json'), file('package.json')] }))).toBe(false);
    const { files: _none, ...unknownFiles } = record({ prKey: 'a', ...low });
    void _none;
    expect(at('fast', unknownFiles as QueueRecord)).toBe(false);
    expect(selectQueue([unknownFiles as QueueRecord], { view: 'fast' }).views.find((v) => v.id === 'fast')?.hint).toContain('1 open PR is not judged: their risk could not be worked out from the files they change, which files they change is not known');
  });

  it('@AC-F02-3.1 Attention: past p75, unowned agent, over size budget, ready to merge', () => {
    expect(at('stale', record({ prKey: 'a', waitHours: 25, p75Hours: 24 }))).toBe(true);
    expect(at('stale', record({ prKey: 'a', waitHours: 24, p75Hours: 24 }))).toBe(false);
    expect(at('unowned', record({ prKey: 'a', author: { kind: 'agent', agent: 'Codex' } }))).toBe(true);
    expect(at('unowned', record({ prKey: 'a', author: { kind: 'agent', agent: 'Codex', directedBy: 'Ana R.' } }))).toBe(false);
    expect(at('unowned', record({ prKey: 'a' }))).toBe(false);
    expect(at('big', record({ prKey: 'a', size: { added: 900, deleted: 101, files: 9, budget: 1000 } }))).toBe(true);
    expect(at('big', record({ prKey: 'a', size: { added: 900, deleted: 100, files: 9, budget: 1000 } }))).toBe(false);
    const done = { checks: 'pass' as const, approvals: { have: 2, need: 2 } };
    expect(at('ready', record({ prKey: 'a', ...done }))).toBe(true);
    expect(at('ready', record({ prKey: 'a', ...done, approvals: { have: 1, need: 2 } }))).toBe(false);
    expect(at('ready', record({ prKey: 'a', ...done, checks: 'running' }))).toBe(false);
    expect(at('ready', record({ prKey: 'a', ...done, openThreads: 1 }))).toBe(false);
    expect(at('ready', record({ prKey: 'a', ...done, conflict: true }))).toBe(false);
  });

  it('@AC-F02-3.1 Sources: GitHub, Azure DevOps, agent-authored, all open', () => {
    const gh = record({ prKey: 'g' });
    const ado = record({ prKey: 'd', source: 'ado', author: { kind: 'agent', agent: 'Codex' } });
    expect(membership(gh)).toEqual(expect.arrayContaining(['gh', 'all']));
    expect(membership(gh)).not.toContain('ado');
    expect(membership(ado)).toEqual(expect.arrayContaining(['ado', 'agent', 'all']));
    expect(membership(ado)).not.toContain('gh');
  });
});

describe('the views as data', () => {
  it('@AC-F02-3.1 has all fourteen, in the sidebar order, each with a label, a group, a hint and a predicate', () => {
    expect(Object.keys(VIEWS)).toEqual([...QUEUE_VIEW_IDS]);
    expect(QUEUE_VIEW_IDS).toHaveLength(14);
    for (const id of QUEUE_VIEW_IDS) expect([VIEWS[id].label, VIEWS[id].hint].every((t) => t.length > 0), id).toBe(true);
    expect([...new Set(QUEUE_VIEW_IDS.map((id) => VIEWS[id].group))]).toEqual(['My queue', 'Attention', 'Sources']);
  });

  it('@AC-F02-3.1 a view\'s count is the length of its rows, over the 50-PR fixture, for every view', async () => {
    const rows = await createFixtureQueuePort(Date.UTC(2026, 11, 16, 12, 0, 0)).list({ id: 'u' as never, kind: 'local' });
    const page = selectQueue(rows, {});
    for (const v of page.views) {
      expect(ids(rows, v.id), v.id).toHaveLength(v.count);
      expect(rows.filter(VIEWS[v.id as keyof typeof VIEWS].matches).length, v.id).toBe(v.count);
    }
    expect(page.views.find((v) => v.id === 'all')?.count).toBe(50);
  });

  it('@AC-F02-3.1 every view of the fixture holds a PR, and each holds only what its predicate says', async () => {
    const rows = await createFixtureQueuePort(Date.UTC(2026, 11, 16, 12, 0, 0)).list({ id: 'u' as never, kind: 'local' });
    for (const id of QUEUE_VIEW_IDS) {
      expect(rows.filter(VIEWS[id].matches).length, id).toBeGreaterThan(0);
      for (const r of selectQueue(rows, { view: id, limit: '500' }).items) expect(VIEWS[id].matches(rows.find((x) => x.prKey === r.prKey) as QueueRecord), `${id} ${r.prKey}`).toBe(true);
    }
  });

  it('@AC-F02-3.1 the fixture has PRs asked of me that are not waiting (answered after the push), and re-requests that are', async () => {
    const rows = await createFixtureQueuePort(Date.UTC(2026, 11, 16, 12, 0, 0)).list({ id: 'u' as never, kind: 'local' });
    const asked = rows.filter((r) => r.facts.requestedMe);
    expect(asked.some((r) => !waitingOnMe(r.facts))).toBe(true);
    expect(asked.some((r) => r.facts.reRequestedAt !== undefined && waitingOnMe(r.facts))).toBe(true);
    expect(rows.some((r) => r.facts.mentionsMe)).toBe(true);
  });

  it('@AC-F02-3.2 Past p75 wait lists each PR with its wait and the threshold', async () => {
    const rows = await createFixtureQueuePort(Date.UTC(2026, 11, 16, 12, 0, 0)).list({ id: 'u' as never, kind: 'local' });
    const stale = selectQueue(rows, { view: 'stale', limit: '500' }).items;
    expect(stale.length).toBeGreaterThan(0);
    for (const i of stale) {
      const item: QueueItem = i;
      expect(item.waitHours, i.prKey).toBeGreaterThan(item.p75Hours);
      expect(item.p75From === 'team' || item.p75From === 'default', i.prKey).toBe(true);
    }
    expect(rows.some((r) => r.waitHours <= r.p75Hours && !stale.some((s) => s.prKey === r.prKey))).toBe(true);
  });
});

// F17 T016 (AC-F17-1.1): the agreed membership of every default view over the 50-PR fixture, written out here and not derived from the code under
// test. Thirteen are what the queue's own predicates chose before the views became criteria (checked once against those predicates when the
// lists were written); the fast path is that list less the one dependency bump, because pack 2.0.0 settles the fast path as the pack's rule
// (every changed file is docs, test or lockfile) with the 300-line cap and the no-conflict test added (spec question 1), and a manifest is none of those.
// A PR is named by its repository and number, which are unique in the fixture.
const AGREED: Readonly<Record<Exclude<QueueViewId, 'all'>, readonly string[]>> = {
  mine: ['billing-api!157', 'billing-api!194', 'billing-api!262', 'billing-api!298', 'billing-api!333', 'billing-api!4821', 'billing-api!4822', 'billing-api!932', 'docs-site#116', 'docs-site#149', 'docs-site#220', 'docs-site#258', 'docs-site#325', 'docs-site#362', 'docs-site#418', 'infra-terraform!130', 'infra-terraform!1310', 'infra-terraform!1322', 'infra-terraform!163', 'infra-terraform!199', 'infra-terraform!234', 'infra-terraform!306', 'infra-terraform!338', 'search-service#107', 'search-service#1498', 'search-service#1503', 'search-service#180', 'search-service#249', 'search-service#286', 'search-service#320', 'web-portal#174', 'web-portal#2290', 'web-portal#2301', 'web-portal#242', 'web-portal#279', 'web-portal#345'],
  raised: ['billing-api!4821', 'infra-terraform!1322', 'web-portal#2301'],
  convo: ['billing-api!298', 'billing-api!4821', 'docs-site#116', 'docs-site#149', 'docs-site#325', 'docs-site#362', 'infra-terraform!1310', 'infra-terraform!163', 'infra-terraform!234', 'search-service#107', 'search-service#144', 'search-service#249', 'search-service#355', 'web-portal#137', 'web-portal#2290'],
  team: ['billing-api!194', 'billing-api!333', 'billing-api!4821', 'billing-api!4822', 'docs-site#220', 'docs-site#362', 'infra-terraform!1310', 'infra-terraform!163', 'infra-terraform!306', 'search-service#107', 'search-service#249', 'web-portal#137', 'web-portal#2301', 'web-portal#279'],
  authored: ['billing-api!194', 'docs-site#258', 'infra-terraform!130', 'search-service#320'],
  fast: ['billing-api!194', 'billing-api!262', 'billing-api!298', 'docs-site#149', 'docs-site#362', 'docs-site#418', 'infra-terraform!130', 'infra-terraform!163', 'search-service#144', 'search-service#1503', 'search-service#180', 'search-service#214', 'search-service#286', 'search-service#320', 'web-portal#313'],
  stale: ['billing-api!157', 'billing-api!333', 'billing-api!4821', 'billing-api!4822', 'docs-site#258', 'docs-site#292', 'docs-site#325', 'docs-site#362', 'infra-terraform!1310', 'infra-terraform!1322', 'infra-terraform!199', 'infra-terraform!234', 'search-service#1498', 'search-service#180', 'search-service#249', 'search-service#286', 'web-portal#101', 'web-portal#137', 'web-portal#2301', 'web-portal#242', 'web-portal#279'],
  unowned: ['billing-api!932', 'docs-site#187', 'docs-site#292', 'docs-site#325', 'infra-terraform!1322'],
  big: ['docs-site#431', 'web-portal#2301'],
  ready: ['docs-site#431', 'search-service#1498'],
  gh: ['docs-site#116', 'docs-site#149', 'docs-site#187', 'docs-site#220', 'docs-site#258', 'docs-site#292', 'docs-site#325', 'docs-site#362', 'docs-site#418', 'docs-site#431', 'search-service#107', 'search-service#144', 'search-service#1498', 'search-service#1503', 'search-service#180', 'search-service#214', 'search-service#249', 'search-service#286', 'search-service#320', 'search-service#355', 'web-portal#101', 'web-portal#137', 'web-portal#174', 'web-portal#208', 'web-portal#2290', 'web-portal#2301', 'web-portal#2311', 'web-portal#242', 'web-portal#279', 'web-portal#313', 'web-portal#345'],
  ado: ['billing-api!124', 'billing-api!157', 'billing-api!194', 'billing-api!229', 'billing-api!262', 'billing-api!298', 'billing-api!333', 'billing-api!4821', 'billing-api!4822', 'billing-api!932', 'infra-terraform!130', 'infra-terraform!1310', 'infra-terraform!1322', 'infra-terraform!163', 'infra-terraform!199', 'infra-terraform!234', 'infra-terraform!268', 'infra-terraform!306', 'infra-terraform!338'],
  agent: ['billing-api!4821', 'billing-api!4822', 'billing-api!932', 'docs-site#116', 'docs-site#149', 'docs-site#187', 'docs-site#220', 'docs-site#258', 'docs-site#292', 'docs-site#325', 'docs-site#362', 'docs-site#418', 'infra-terraform!1322', 'search-service#1503'],

};

describe('the default criteria reproduce the agreed membership over the 50-PR fixture (T016)', () => {
  const short = (k: string): string => k.split('/').pop() as string;
  const fixture = () => createFixtureQueuePort(Date.UTC(2026, 11, 16, 12, 0, 0)).list({ id: 'u' as never, kind: 'local' });

  for (const id of QUEUE_VIEW_IDS.filter((v) => v !== 'all')) {
    it(`@AC-F17-1.1 ${id} holds exactly the PRs agreed for it, rows and count`, async () => {
      const rows = await fixture();
      const page = selectQueue(rows, { view: id, limit: '500' });
      const agreed = [...(AGREED as Readonly<Record<string, readonly string[]>>)[id] ?? []];
      expect(agreed.length, id).toBeGreaterThan(0);
      expect(page.items.map((i) => short(i.prKey)).sort(), id).toEqual(agreed.sort());
      expect(page.views.find((v) => v.id === id)?.count, id).toBe(agreed.length);
    });
  }

  it('@AC-F17-1.1 all holds the 50, and the 50 are distinct by repository and number', async () => {
    const rows = await fixture();
    expect(new Set(rows.map((r) => short(r.prKey))).size).toBe(50);
    expect(selectQueue(rows, { view: 'all', limit: '500' }).total).toBe(50);
  });

  it('@AC-F17-1.1 a dependency bump that edits a manifest is not on the fast path, and a docs or tests PR over the line cap or with a conflict is not either', async () => {
    const rows = await fixture();
    const on = new Set(AGREED.fast);
    const find = (n: string) => rows.find((r) => short(r.prKey) === n);
    expect(find('billing-api!932')?.risk).toBe('low');
    expect(on.has('billing-api!932')).toBe(false);
    expect(find('docs-site#431')?.risk).toBe('low');
    expect(on.has('docs-site#431')).toBe(false);
    expect(find('web-portal#101')?.conflict).toBe(true);
    expect(on.has('web-portal#101')).toBe(false);
  });
});

// F17 T019 (AC-F17-1.1): the queue tells the criteria section what each view found, so "matches nothing for 30 days" can be said.
describe('what the queue reports of each view', () => {
  const observed = (rows: readonly QueueRecord[], unknownFor: (r: QueueRecord) => boolean = () => false) => {
    const told: { criterionId: string; version: number; matched: boolean }[][] = [];
    const base = builtinViewSet();
    const views = { ...base, verdicts: (r: QueueRecord) => new Map([...base.verdicts(r)].map(([id, v]) => [id, id === 'ado' && unknownFor(r) ? 'unknown' : v] as const)), observe: (x: typeof told[number]) => void told.push([...x]) };
    selectQueue(rows, { view: 'mine' }, { views: views as typeof base });
    return told[0] ?? [];
  };

  it('says a view matched when a PR is in it, and that it did not when every open PR was judged and none is', () => {
    const told = observed([record({ prKey: 'gh:contoso/docs-site#1' })]);
    expect(told.find((t) => t.criterionId === 'view.github')?.matched).toBe(true);
    expect(told.find((t) => t.criterionId === 'view.azure-devops')?.matched).toBe(false);
  });

  it('says nothing of a view it could not judge over every PR, nor when there is no PR at all', () => {
    expect(observed([record({ prKey: 'gh:contoso/docs-site#1' })], () => true).some((t) => t.criterionId === 'view.azure-devops')).toBe(false);
    expect(observed([])).toEqual([]);
  });
});
