import type { Principal, Ulid } from '@prdash/contracts';
import { QUEUE_VIEW_IDS } from '@prdash/shared';
import { describe, expect, it } from 'vitest';
import { DEFAULT_WEIGHTS, type QueueRecord } from '../index.js';
import { VIEWS, createQueue, selectQueue, withReadiness } from './views-support.js';

// F02 T044 (AC-F02-1.5): a draft is between the person who opened it and their CI, so by default it asks nothing of the team.
// Off: no view, count, search result or Next PR holds a draft, whoever opened it, and the response says how many are hidden.
// On: drafts are listed with a Draft label and are never in Ready to merge or the low-risk fast path.

const me: Principal = { id: 'me' as Ulid, kind: 'local' };

function record(over: Partial<QueueRecord> & { prKey: string; number: number }): QueueRecord {
  return withReadiness({
    source: 'github', org: 'contoso', repo: 'contoso/docs-site', title: 'A title', url: 'https://github.example/contoso/docs-site/pull/1',
    author: { kind: 'human', name: 'Riley Quinn' }, waitHours: 5, p75Hours: 24, p75From: 'team', size: { added: 10, deleted: 2, files: 1, budget: 1000 },
    risk: 'low', riskFrom: 'docs/**', ai: { state: 'not-run' }, checks: 'pass', approvals: { have: 1, need: 1 }, openThreads: 0, conflict: false,
    newCommits: 0, repliesWaiting: 0, score: 10, factors: [{ label: 'Waiting', points: 10 }], files: [{ path: 'docs/a.md', kind: 'docs', status: 'modified' }],
    facts: { requestedMe: true, requestedTeam: false, lastPushAt: 0, mentionsMe: false, authoredByMe: false }, ...over,});
}

const ready = record({ prKey: 'gh:a#1', number: 1, title: 'Fix the footer' });
const draft = record({ prKey: 'gh:a#2', number: 2, title: 'WIP: new nav', draft: true });
// The author is me, and the draft is an agent's: neither makes a draft count.
const mineDraft = record({ prKey: 'gh:a#3', number: 3, title: 'WIP: my own', draft: true, facts: { requestedMe: false, requestedTeam: false, lastPushAt: 0, mentionsMe: false, authoredByMe: true }, openThreads: 1 });
const agentDraft = record({ prKey: 'gh:a#4', number: 4, title: 'WIP: agent work', draft: true, author: { kind: 'agent', agent: 'Autofix Agent', directedBy: 'Riley Quinn' } });
const rows = [ready, draft, mineDraft, agentDraft];

describe('Show draft PRs is off (the default)', () => {
  it('@AC-F02-1.5 leaves a draft out of every view, count and the all-open total, whoever opened it', () => {
    for (const view of QUEUE_VIEW_IDS) {
      const out = selectQueue(rows, { view, limit: '500' });
      expect(out.items.some((i) => i.number > 1), view).toBe(false);
      expect(out.views.find((v) => v.id === view)?.count, view).toBe(rows.filter((r) => r.draft !== true).filter(VIEWS[view].matches).length);
    }
    const all = selectQueue(rows, { view: 'all' });
    expect(all.all).toBe(1);
    expect(all.total).toBe(1);
  });

  it('@AC-F02-1.5 says how many it hid, and a search does not find one', () => {
    expect(selectQueue(rows, { view: 'mine' }).hiddenDrafts).toBe(3);
    const found = selectQueue(rows, { q: 'WIP' });
    expect(found.items).toEqual([]);
    expect(found.hiddenDrafts).toBe(3);
  });

  it('says none are hidden when there are no drafts', () => {
    expect(selectQueue([ready], { view: 'mine' }).hiddenDrafts).toBe(0);
  });

  it('does not let a draft sway a view\'s "not judged" note', () => {
    const unknownRisk = record({ prKey: 'gh:a#5', number: 5, draft: true, risk: 'unknown' });
    const out = selectQueue([ready, unknownRisk], { view: 'fast' });
    expect(out.views.find((v) => v.id === 'fast')?.hint).not.toMatch(/not judged/);
  });
});

describe('Show draft PRs is on', () => {
  it('@AC-F02-1.5 lists drafts with their label and counts them, and says none are hidden', () => {
    const out = selectQueue(rows, { view: 'all', limit: '500' }, { showDrafts: true });
    expect(out.items.map((i) => i.number)).toEqual([1, 2, 3, 4]);
    expect(out.items.filter((i) => i.draft === true).map((i) => i.number)).toEqual([2, 3, 4]);
    expect(out.all).toBe(4);
    expect(out.hiddenDrafts).toBe(0);
    expect(selectQueue(rows, { q: 'WIP' }, { showDrafts: true }).total).toBe(3);
  });

  it('@AC-F02-1.5 never puts a draft in Ready to merge or the fast path, even when everything else qualifies', () => {
    const out = selectQueue(rows, { view: 'ready' }, { showDrafts: true });
    expect(out.items.map((i) => i.number)).toEqual([1]);
    expect(selectQueue(rows, { view: 'fast' }, { showDrafts: true }).items.map((i) => i.number)).toEqual([1]);
    // The same PR, once marked ready, is in both.
    const { draft: _was, ...published } = draft;
    void _was;
    expect(selectQueue([published], { view: 'ready' }, { showDrafts: true }).items.map((i) => i.number)).toEqual([2]);
  });

  it('@AC-F02-1.5 still shows a draft in Waiting on me, scored like any other PR', () => {
    expect(selectQueue(rows, { view: 'mine' }, { showDrafts: true }).items.map((i) => i.number).sort()).toEqual([1, 2, 4]);
  });
});

describe('the queue reads the setting each time', () => {
  const port = { list: () => Promise.resolve(rows) };
  const settings = (showDrafts: boolean) => () => Promise.resolve({ weights: DEFAULT_WEIGHTS, defaultP75Hours: 24, sizeBudget: 400, showDrafts });

  it('@AC-F02-1.5 hides drafts when the setting is off and lists them when it is on, with no rebuild', async () => {
    let on = false;
    const queue = createQueue({ port, settings: (who) => settings(on)().then((s) => (who === me ? s : s)) });
    expect((await queue.select(me, { view: 'all' })).items.map((i) => i.number)).toEqual([1]);
    on = true;
    const shown = await queue.select(me, { view: 'all' });
    expect(shown.items.map((i) => i.number).sort()).toEqual([1, 2, 3, 4]);
    expect(shown.items.find((i) => i.number === 2)?.draft).toBe(true);
  });
});
