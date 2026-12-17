import type { Check, Comment, PrKey, PullRequestDetail, Reviewer, Thread, Vote } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { deriveEvents, type DerivedEvent, type DeriveInput } from '../domain/derive-events.js';

// F01 T016: the diff of a fetched PR against its stored snapshot to change events. Keys come from platform facts, so the log's
// UNIQUE (source, key) makes a replay harmless; the property tests below check that on generated histories.

const T0 = Date.UTC(2026, 11, 16, 12);
const SRC = 'gh:github.com';
const REPO = `${SRC}/acme/api`;
const key = (n: number): PrKey => `${REPO}#${n}` as PrKey;
const sha = (c: string): string => c.repeat(40);
const ME = { platformUserId: 'U_me', login: 'me-login' };
const PRIYA = { platformUserId: 'U_priya', login: 'priya', kind: 'person' as const };

function detail(over: Partial<PullRequestDetail> = {}): PullRequestDetail {
  return {
    prKey: key(7), platformId: 'PR_7', repo: 'acme/api', number: 7, state: 'open', draft: false, title: 'Add retries', body: 'Adds retries.', author: PRIYA, baseRef: 'main', headRef: 'f/retries', headSha: sha('a'),
    createdAt: T0 - 9000, updatedAt: T0 - 1000, labels: [],
    reviewers: [], threads: [], votes: [], checks: [], policies: [],
    revisions: [{ revisionId: sha('a'), kind: 'head-sha', sha: sha('a'), pushedAt: T0 - 8000, forcePush: false }],
    files: [], workItems: [],
    ...over,
  };
}
const base = detail();

const input = (previous: PullRequestDetail | undefined, next: PullRequestDetail, over: Partial<DeriveInput> = {}): DeriveInput =>
  ({ sourceId: SRC, previous, next, me: [ME], backfill: false, ...over });
const derive = (previous: PullRequestDetail | undefined, next: PullRequestDetail, over: Partial<DeriveInput> = {}): DerivedEvent[] => deriveEvents(input(previous, next, over));
const kinds = (events: readonly DerivedEvent[]): string[] => events.map((e) => e.kind);
const only = (events: readonly DerivedEvent[], kind: string): DerivedEvent[] => events.filter((e) => e.kind === kind);

const comment = (id: string, body = 'Looks good', at = T0): Comment => ({ platformId: id, author: PRIYA, body, createdAt: at });
const thread = (id: string, comments: Comment[], over: Partial<Thread> = {}): Thread => ({ platformId: id, kind: 'issue', resolved: false, outdated: false, comments, ...over });
const reviewer = (ref: string, requestedAt?: number): Reviewer => ({ reviewerRef: ref, kind: 'account', login: ref, required: false, ...(requestedAt === undefined ? {} : { requestedAt }) });
const vote = (ref: string, value: Vote['value'], at: number): Vote => ({ reviewerRef: ref, value, platformValue: value.toUpperCase(), votedAt: at, stale: false });
const check = (name: string, state: Check['state'], revisionId = sha('a')): Check => ({ name, state, required: false, revisionId });

describe('one event per kind (AC-F01-2.4) @AC-F01-2.4', () => {
  it('opened: a PR seen for the first time after the first sync is opened once, with the platform id in the key', () => {
    const events = derive(undefined, base);
    expect(kinds(events)).toEqual(['pr.opened']);
    expect(events[0]).toMatchObject({ sourceId: SRC, eventKey: 'open:PR_7', prKey: key(7), platformAt: base.createdAt, backfill: false });
  });

  it('pushed: a new head commit is one pr.pushed keyed by the sha; an Azure DevOps iteration by its number', () => {
    const next = detail({ headSha: sha('b'), revisions: [...base.revisions, { revisionId: sha('b'), kind: 'head-sha', sha: sha('b'), pushedAt: T0, forcePush: true }] });
    const events = derive(base, next);
    expect(kinds(events)).toEqual(['pr.pushed']);
    expect(events[0]).toMatchObject({ eventKey: `push:${key(7)}:${sha('b')}`, platformAt: T0, payload: { revisionId: sha('b'), forcePush: true } });

    const ado = detail({ revisions: [{ revisionId: '1', kind: 'iteration', sha: sha('a'), pushedAt: T0 - 8000, forcePush: false }] });
    const ado2 = detail({ revisions: [...ado.revisions, { revisionId: '2', kind: 'iteration', sha: sha('b'), pushedAt: T0, forcePush: false }] });
    expect(only(derive(ado, ado2), 'pr.pushed').map((e) => e.eventKey)).toEqual(['pr:PR_7:iteration:2']);
  });

  it('comment: a new comment is one comment.added keyed by its platform id', () => {
    const next = detail({ threads: [thread('T1', [comment('C1')])] });
    const events = derive(base, next);
    expect(kinds(events)).toEqual(['comment.added']);
    expect(events[0]).toMatchObject({ eventKey: 'comment:C1', platformAt: T0, payload: { threadId: 'T1', authorId: 'U_priya' } });
  });

  it('mention: an @ of the user in a new comment is one mention.received, next to its comment.added', () => {
    const next = detail({ threads: [thread('T1', [comment('C1', 'Can you look, @me-login?')])] });
    const events = derive(base, next);
    expect(only(events, 'mention.received')).toHaveLength(1);
    expect(only(events, 'mention.received')[0]).toMatchObject({ eventKey: 'mention:C1:U_me', payload: { commentId: 'C1', accountId: 'U_me' } });
    expect(only(events, 'comment.added')).toHaveLength(1);
  });

  it('mention: another login that merely starts with the user\'s, and an email address are not mentions', () => {
    const next = detail({ threads: [thread('T1', [comment('C1', '@me-login2 and mail me-login@acme.test')])] });
    expect(only(derive(base, next), 'mention.received')).toEqual([]);
  });

  it('mention: an Azure DevOps mention names the account id, and one in the description counts once', () => {
    const withId = detail({ threads: [thread('T1', [comment('C1', 'ping @<U_me>')])] });
    expect(only(derive(base, withId), 'mention.received')).toHaveLength(1);
    const described = detail({ body: 'cc @me-login' });
    const events = derive(base, described);
    expect(only(events, 'mention.received').map((e) => e.eventKey)).toEqual(['mention:body:PR_7:U_me']);
    expect(only(derive(described, detail({ body: 'cc @me-login, thanks' })), 'mention.received')).toEqual([]);
  });

  it('review requested: a new reviewer is one review.requested, keyed by when the platform says it was asked', () => {
    const events = derive(base, detail({ reviewers: [reviewer('U_me', T0 - 500)] }));
    expect(kinds(events)).toEqual(['review.requested']);
    expect(events[0]).toMatchObject({ eventKey: `reqrev:${key(7)}:U_me:${T0 - 500}`, platformAt: T0 - 500 });
  });

  it('vote: a new vote is one vote.changed; the same value at the same time is not a change', () => {
    const next = detail({ votes: [vote('U_me', 'approved', T0)] });
    const events = derive(base, next);
    expect(kinds(events)).toEqual(['vote.changed']);
    expect(events[0]).toMatchObject({ eventKey: `vote:${key(7)}:U_me:approved:${T0}`, payload: { reviewerRef: 'U_me', value: 'approved' } });
    expect(derive(next, detail({ votes: [vote('U_me', 'approved', T0)] }))).toEqual([]);
    expect(only(derive(next, detail({ votes: [vote('U_me', 'changes-requested', T0 + 10)] })), 'vote.changed')).toHaveLength(1);
  });

  it('check state: a check that changes state on a head is one check.changed per state', () => {
    const pending = detail({ checks: [check('ci/build', 'pending')] });
    expect(kinds(derive(base, pending))).toEqual(['check.changed']);
    const events = derive(pending, detail({ checks: [check('ci/build', 'success')] }));
    expect(kinds(events)).toEqual(['check.changed']);
    expect(events[0]).toMatchObject({ eventKey: `check:${key(7)}:${sha('a')}:ci/build:success`, payload: { name: 'ci/build', state: 'success', revisionId: sha('a') } });
  });

  it('merge: a merged PR is one pr.merged keyed by the platform id, stamped with the merge time', () => {
    const events = derive(base, detail({ state: 'merged', mergedAt: T0, closedAt: T0 }));
    expect(kinds(events)).toEqual(['pr.merged']);
    expect(events[0]).toMatchObject({ eventKey: 'merge:PR_7', platformAt: T0 });
  });

  it('close: a PR closed without a merge is one pr.closed; a reopen is one pr.reopened', () => {
    const closed = detail({ state: 'closed', closedAt: T0, updatedAt: T0 });
    const events = derive(base, closed);
    expect(kinds(events)).toEqual(['pr.closed']);
    expect(events[0]?.eventKey).toBe(`close:PR_7:${T0}`);
    const reopened = derive(closed, detail({ updatedAt: T0 + 60_000 }));
    expect(kinds(reopened)).toEqual(['pr.reopened']);
    expect(reopened[0]?.eventKey).toBe(`reopen:PR_7:${T0 + 60_000}`);
  });
});

describe('the rest of what F01 produces', () => {
  it('updated: title, body, base branch and draft each give one pr.updated per changed field, without the text', () => {
    const next = detail({ title: 'Add retries (v2)', body: 'secret body text', baseRef: 'release', draft: true, updatedAt: T0 });
    const events = derive(base, next);
    expect(only(events, 'pr.updated').map((e) => e.payload['field']).sort()).toEqual(['base', 'body', 'draft', 'title']);
    expect(only(events, 'pr.updated').map((e) => e.eventKey).sort()).toEqual([`upd:${key(7)}:base:${T0}`, `upd:${key(7)}:body:${T0}`, `upd:${key(7)}:draft:${T0}`, `upd:${key(7)}:title:${T0}`]);
    expect(JSON.stringify(events)).not.toContain('secret body text');
  });

  it('resolved: a thread that was open and is now resolved is one thread.resolved', () => {
    const open = detail({ threads: [thread('T1', [comment('C1')])] });
    const events = derive(open, detail({ threads: [thread('T1', [comment('C1')], { resolved: true })], updatedAt: T0 }));
    expect(kinds(events)).toEqual(['thread.resolved']);
    expect(events[0]?.eventKey).toBe(`resolved:T1:${T0}`);
  });

  it('removed: a reviewer who is no longer asked is one reviewer.removed', () => {
    const asked = detail({ reviewers: [reviewer('U_me', T0 - 500)] });
    const events = derive(asked, detail({ updatedAt: T0 }));
    expect(kinds(events)).toEqual(['reviewer.removed']);
    expect(events[0]?.eventKey).toBe(`unreq:${key(7)}:U_me:${T0}`);
  });

  it('policy: a requirement that changes state is one policy.changed, keyed with the head it was judged on', () => {
    const policy = (state: 'pending' | 'satisfied') => ({ name: 'Required reviewers', kind: 'required-reviewers' as const, state, blocking: true });
    const events = derive(detail({ policies: [policy('pending')] }), detail({ policies: [policy('satisfied')] }));
    expect(kinds(events)).toEqual(['policy.changed']);
    expect(events[0]?.eventKey).toBe(`policy:${key(7)}:Required reviewers:satisfied:${sha('a')}`);
  });

  it('moved: a rename or transfer keeps the platform id, is one pr.moved under the new key and repeats nothing else', () => {
    const newKey = `${SRC}/acme/api-v2#7` as PrKey;
    const events = derive(base, detail({ prKey: newKey, repo: 'acme/api-v2' }));
    expect(kinds(events)).toEqual(['pr.moved']);
    expect(events[0]).toMatchObject({ eventKey: `moved:PR_7:${newKey}`, prKey: newKey, payload: { from: key(7) } });
  });

  it('an unchanged PR gives nothing, and a change that moves nothing the log tracks (labels, mergeable) gives nothing', () => {
    expect(derive(base, detail())).toEqual([]);
    expect(derive(base, detail({ labels: ['bug'], mergeable: 'conflicting', updatedAt: T0 }))).toEqual([]);
  });

  it('events carry ids and flags only: no title, body, comment text or path', () => {
    const next = detail({ title: 'T-secret', body: 'B-secret', threads: [thread('T1', [comment('C1', 'C-secret @me-login')], { path: 'src/P-secret.ts' })], reviewers: [reviewer('U_me', T0)], votes: [vote('U_me', 'approved', T0)] });
    expect(JSON.stringify(derive(base, next))).not.toMatch(/secret/);
  });
});

describe('the first sync (backfill)', () => {
  it('a PR seen in a source\'s first sync is one pr.discovered, flagged backfill, and never a pr.opened', () => {
    const events = derive(undefined, detail({ threads: [thread('T1', [comment('C1')])], reviewers: [reviewer('U_me')], votes: [vote('U_me', 'approved', T0)] }), { backfill: true });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: 'pr.discovered', eventKey: `disc:${key(7)}`, backfill: true });
  });

  it('every event of a first sync is flagged backfill, including a diff against an earlier snapshot', () => {
    const events = derive(base, detail({ threads: [thread('T1', [comment('C1')])] }), { backfill: true });
    expect(events.every((e) => e.backfill)).toBe(true);
    expect(derive(base, detail({ threads: [thread('T1', [comment('C1')])] })).every((e) => !e.backfill)).toBe(true);
  });
});

describe('a new comment is one event across two polls (AC-F01-2.3) @AC-F01-2.3', () => {
  it('the poll that sees it records one comment.added, the next poll that sees the same PR records none', () => {
    const next = detail({ threads: [thread('T1', [comment('C1', 'Please rename this')])] });
    const first = derive(base, next);
    const second = derive(next, next);
    expect(only(first, 'comment.added')).toHaveLength(1);
    expect(second).toEqual([]);
  });

  it('a lost snapshot cannot double it: the same comment derives the same key', () => {
    const next = detail({ threads: [thread('T1', [comment('C1')])] });
    expect(only(derive(base, next), 'comment.added')[0]?.eventKey).toBe(only(derive(detail(), next), 'comment.added')[0]?.eventKey);
  });
});

// ---- Replay properties: generated histories, a seeded generator so a failure repeats ----

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x1_0000_0000;
  };
}

/** A step adds one new fact to the PR: independent of the others, so any order reaches the same PR. */
type Step = (d: PullRequestDetail) => PullRequestDetail;
function randomSteps(rand: () => number, count: number): Step[] {
  const steps: Step[] = [];
  for (let i = 0; i < count; i += 1) {
    const at = T0 + i * 1000;
    const text = rand() < 0.5 ? 'hi @me-login' : 'hi';
    switch (Math.floor(rand() * 6)) {
      case 0: steps.push((d) => ({ ...d, threads: [...d.threads, thread(`T${i}`, [comment(`C${i}`, text, at)])] })); break;
      case 1: steps.push((d) => ({ ...d, revisions: [...d.revisions, { revisionId: sha(String.fromCharCode(98 + i)), kind: 'head-sha', sha: sha(String.fromCharCode(98 + i)), pushedAt: at, forcePush: false }] })); break;
      case 2: steps.push((d) => ({ ...d, reviewers: [...d.reviewers, reviewer(`U_r${i}`, at)] })); break;
      case 3: steps.push((d) => ({ ...d, votes: [...d.votes, vote(`U_v${i}`, 'approved', at)] })); break;
      case 4: steps.push((d) => ({ ...d, checks: [...d.checks, check(`ci/job-${i}`, 'success')] })); break;
      default: steps.push((d) => ({ ...d, threads: [...d.threads, thread(`T${i}`, [comment(`C${i}`, 'a', at)], { resolved: false })] }));
    }
  }
  return steps;
}
const shuffled = <T,>(items: readonly T[], rand: () => number): T[] => {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
};
/** What the log holds after a history is applied one poll at a time: the keys, deduped as UNIQUE (source, key) does. */
function applyHistory(details: readonly PullRequestDetail[], log = new Map<string, DerivedEvent>()): Map<string, DerivedEvent> {
  let previous: PullRequestDetail | undefined;
  for (const d of details) {
    for (const e of derive(previous, d)) if (!log.has(e.eventKey)) log.set(e.eventKey, e);
    previous = d;
  }
  return log;
}
const prefixes = (steps: readonly Step[]): PullRequestDetail[] => steps.reduce<PullRequestDetail[]>((all, step) => [...all, step(all[all.length - 1] ?? base)], [base]);

describe('replay properties (AC-F01-2.3) @AC-F01-2.3', () => {
  it('replaying a history, from the start or from where it stopped, appends nothing new', () => {
    for (let seed = 1; seed <= 60; seed += 1) {
      const rand = rng(seed);
      const history = prefixes(randomSteps(rand, 1 + Math.floor(rand() * 8)));
      const log = applyHistory(history);
      const before = [...log.keys()].sort();
      applyHistory(history, log);
      applyHistory(history.slice(-1), log);
      expect([...log.keys()].sort()).toEqual(before);
      for (const d of history) expect(derive(d, d)).toEqual([]);
    }
  });

  it('the same facts arriving in a different order, or several in one poll, append the same set of events', () => {
    for (let seed = 1; seed <= 60; seed += 1) {
      const rand = rng(seed * 7919);
      const steps = randomSteps(rand, 2 + Math.floor(rand() * 7));
      const inOrder = applyHistory(prefixes(steps));
      const other = applyHistory(prefixes(shuffled(steps, rand)));
      const oneJump = applyHistory([base, steps.reduce((d, step) => step(d), base)]);
      expect([...other.keys()].sort()).toEqual([...inOrder.keys()].sort());
      expect([...oneJump.keys()].sort()).toEqual([...inOrder.keys()].sort());
    }
  });

  it('every derived key is built from platform facts: the same derivation twice is the same list', () => {
    const next = detail({ threads: [thread('T1', [comment('C1', '@me-login')])], reviewers: [reviewer('U_me', T0)], votes: [vote('U_me', 'approved', T0)], checks: [check('ci/b', 'failure')] });
    expect(derive(base, next)).toEqual(derive(base, next));
    expect(new Set(derive(base, next).map((e) => e.eventKey)).size).toBe(derive(base, next).length);
  });
});
