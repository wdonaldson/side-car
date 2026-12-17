import type { QueueItem, QueueViewId } from '@prdash/shared';
import { QUEUE_VIEW_IDS } from '@prdash/shared';
import { describe, expect, it } from 'vitest';
import { FAST_PATH_MAX_LINES, waitingOnMe, type QueueRecord, type ReviewFacts } from '../index.js';
import { VIEWS, membership, selectQueue } from './views-support.js';
import { createFixtureQueuePort } from '../index.js';

// The views as data (F02 T010, US3): each is a label, a group and one predicate; its count is the length of the rows the same
// predicate selects. The predicates are the spec's table "The views".

const PUSH = Date.UTC(2026, 11, 16, 9, 0, 0);
const HOUR = 3_600_000;
const facts = (over: Partial<ReviewFacts> = {}): ReviewFacts => ({ requestedMe: false, requestedTeam: false, lastPushAt: PUSH, mentionsMe: false, authoredByMe: false, ...over });

function record(over: Partial<QueueRecord> & { prKey: string }): QueueRecord {
  return {
    source: 'github', org: 'contoso', repo: 'contoso/docs-site', number: 1, title: 'A title', url: 'https://github.example/contoso/docs-site/pull/1',
    author: { kind: 'human', name: 'Riley Quinn' }, waitHours: 5, p75Hours: 24, p75From: 'team', size: { added: 10, deleted: 2, files: 1, budget: 1000 },
    risk: 'medium', riskFrom: 'src/**', ai: { state: 'not-run' }, checks: 'running', approvals: { have: 0, need: 1 }, openThreads: 0, conflict: false,
    newCommits: 0, repliesWaiting: 0, score: 10, factors: [{ label: 'Waiting', points: 10 }], facts: facts(), ...over,
  };
}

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
    const low = { risk: 'low' as const, checks: 'pass' as const };
    expect(at('fast', record({ prKey: 'a', ...low }))).toBe(true);
    expect(at('fast', record({ prKey: 'a', ...low, risk: 'medium' }))).toBe(false);
    expect(at('fast', record({ prKey: 'a', ...low, checks: 'fail' }))).toBe(false);
    expect(at('fast', record({ prKey: 'a', ...low, conflict: true }))).toBe(false);
    expect(at('fast', record({ prKey: 'a', ...low, size: { added: FAST_PATH_MAX_LINES, deleted: 0, files: 2, budget: 1000 } }))).toBe(false);
    // A clean AI review does not make a medium-risk PR low risk.
    expect(at('fast', record({ prKey: 'a', checks: 'pass', ai: { state: 'none' } }))).toBe(false);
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
