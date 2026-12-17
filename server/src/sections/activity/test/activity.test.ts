import type { ActivityData, Clock, Ids, Principal, Ulid } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { createMemoryActivityStore } from '../adapters/memory-store.js';
import { createActivity, summarize } from '../domain/activity.js';
import { ACTIVITY_COLUMNS, ACTIVITY_SCHEMA, type ActivityRow } from '../domain/store.js';

// AC-F00-8.5: when a sync, an agent run or a post happens, the user can see what happened, why, which click caused a
// post, and what a run cost. Nothing secret reaches an entry (constitution XI, ADR-0005, AC-F00-5.2).

const me: Principal = { id: 'me' as Ulid, kind: 'local' };
const other: Principal = { id: 'other' as Ulid, kind: 'local' };
// Built at run time so that no file in the repository holds a token-shaped value.
const canary = `ghp_${'a1B2'.repeat(9)}`;

function setup(correlation: () => Record<string, string> = () => ({})) {
  const clock = { t: Date.UTC(2026, 11, 16, 10, 0, 0) };
  let n = 0;
  const ids: Ids = { ulid: () => `ID${String(++n).padStart(4, '0')}` as Ulid };
  const c: Clock = { now: () => clock.t, localDay: (at = clock.t) => new Date(at).toISOString().slice(0, 10) };
  const store = createMemoryActivityStore();
  const activity = createActivity({ store, clock: c, ids, correlation });
  return { activity, store, clock };
}

const sync = { source: 'gh:github.com', durationMs: 1200, prsChanged: 3, events: 7, apiCalls: 12, rateRemaining: 4800 };
const finished = (over: Partial<Parameters<ReturnType<typeof setup>['activity']['recordRun']>[1]> = {}) => ({
  runId: 'run-1', phase: 'finished' as const, trigger: { ruleIds: ['risky-paths'] }, engine: 'claude-cli', model: 'sonnet', costMicros: 42_000, durationMs: 90_000, ...over,
});

describe('what an entry says @AC-F00-8.5', () => {
  it('records a sync with its source, outcome and duration', async () => {
    const { activity } = setup();
    const e = await activity.recordSync(me, sync, 'scheduled poll');
    expect(e.summary).toBe('Synced gh:github.com: 3 PRs changed, 7 events, 12 API calls');
    expect(e.subject).toBe('gh:github.com');
    expect(e.why).toBe('scheduled poll');
    expect(e.data).toEqual({ kind: 'sync', ...sync });
    expect(e.owner).toEqual(me);
    expect(e.at).toBe(Date.UTC(2026, 11, 16, 10));
  });

  it('records a partial sync as such', async () => {
    const { activity } = setup();
    const e = await activity.recordSync(me, { ...sync, prsChanged: 1, partial: 'rate limited' });
    expect(e.summary).toContain('(partial: rate limited)');
    expect(e.summary).toContain('1 PR changed');
  });

  it('records a run with why (rule, criterion or click), cost and duration', async () => {
    const { activity, store } = setup();
    const e = await activity.recordRun(me, finished({ trigger: { ruleIds: ['risky-paths', 'big-diff'], criterion: 'c1@2', manualActionId: 'act-9' } }), 'gh:github.com/acme/api#7');
    expect(e.summary).toBe('Agent run finished on claude-cli (sonnet), cost $0.04');
    expect(e.why).toBe('rule risky-paths, big-diff; criterion c1@2; click act-9');
    expect(e.subject).toBe('gh:github.com/acme/api#7');
    expect(e.correlation).toMatchObject({ runId: 'run-1', actionId: 'act-9', principalId: 'me' });
    const [row] = await store.query({ ownerId: 'me', limit: 5 });
    expect(row).toMatchObject({ kind: 'agent-run', runId: 'run-1', costMicros: 42_000, durationMs: 90_000, actionId: 'act-9' });
  });

  it('says so when a run has no known cost, and when it was skipped or deferred', async () => {
    const { activity } = setup();
    expect((await activity.recordRun(me, finished({ costMicros: null }))).summary).toContain('cost unknown');
    expect((await activity.recordRun(me, { runId: 'r2', phase: 'skipped', trigger: {}, engine: 'claude-cli', reason: 'over the daily cap' })).summary).toBe('Agent run skipped on claude-cli: over the daily cap');
  });

  it('records a post with the click that caused it @TM-ACT-RECORD', async () => {
    const { activity } = setup();
    const e = await activity.recorder.record(me, {
      kind: 'post', actionId: 'act-1', actionKind: 'merge', surface: 'review-header', key: 'm', confirmation: 'Merge into main; everyone sees it', result: 'succeeded',
    }, 'gh:github.com/acme/api#7');
    expect(e.summary).toBe('Posted merge from review-header');
    expect(e.why).toBe('click act-1 on review-header, key m');
    expect(e.correlation).toMatchObject({ actionId: 'act-1', principalId: 'me' });
    expect(e.data).toMatchObject({ confirmation: 'Merge into main; everyone sees it' });
    expect((await activity.recorder.record(me, { kind: 'post', actionId: 'act-2', actionKind: 'comment', surface: 'focus-card', result: 'failed' })).summary).toBe('Failed to post comment from focus-card');
  });

  it('adds the correlation ids of the work in progress', async () => {
    const { activity } = setup(() => ({ cycleId: 'cyc-1', reqId: 'req-1' }));
    const e = await activity.recordSync(me, sync);
    expect(e.correlation).toEqual({ cycleId: 'cyc-1', reqId: 'req-1', principalId: 'me' });
  });

  it('summarizes every kind of entry in one line, never with the changed values', () => {
    const cases: ActivityData[] = [
      { kind: 'settings', key: 'sync.interval', scope: 'global', from: 60, to: 30 },
      { kind: 'criteria', criterionId: 'c1', fromVersion: 1, toVersion: 2, scope: 'repo:a' },
      { kind: 'credentials', ref: 'file:~/.tokens/gh', event: 'expiring' },
      { kind: 'focus', event: 'snoozed', prKey: 'github:contoso/app#7', detail: 'until-push' },
      { kind: 'notify', channel: 'desktop', what: '3 PRs need you', why: 'digest' },
      { kind: 'system', event: 'paused', detail: 'user paused sync' },
    ];
    expect(cases.map(summarize)).toEqual([
      'Changed sync.interval at global',
      'Criterion c1 saved, version 1 to 2, at repo:a',
      'Credential file:~/.tokens/gh: expiring',
      'Focus: snoozed, until-push',
      'Notified through desktop: 3 PRs need you',
      'paused: user paused sync',
    ]);
  });
});

describe('Activity never holds a secret @AC-F00-8.5 @TM-SECRET-LOG', () => {
  it('redacts a token-shaped value in any field, in the summary, why, subject and data', async () => {
    const { activity, store } = setup();
    const e = await activity.recorder.record(
      me,
      { kind: 'system', event: 'worker-recovered', detail: `retry with ${canary} failed` },
      `src ${canary}`,
      `because ${canary}`,
    );
    const stored = JSON.stringify(await store.query({ ownerId: 'me', limit: 10 }));
    for (const text of [JSON.stringify(e), stored]) expect(text).not.toContain(canary);
    expect(e.summary).toBe('worker-recovered: retry with [secret] failed');
    expect(e.why).toBe('because [secret]');
  });

  it('removes a value changed under a secret-shaped settings key, and keeps the others', async () => {
    const { activity } = setup();
    const secretKey = await activity.recorder.record(me, { kind: 'settings', key: 'sources.gh.token', scope: 'global', from: 'old-value', to: 'new-value' });
    expect(secretKey.data).toMatchObject({ from: '[secret]', to: '[secret]' });
    const plain = await activity.recorder.record(me, { kind: 'settings', key: 'sync.interval', scope: 'global', from: 60, to: 30 });
    expect(plain.data).toMatchObject({ from: 60, to: 30 });
    const leak = await activity.recorder.record(me, { kind: 'settings', key: 'ui.note', scope: 'global', from: 'x', to: canary });
    expect(JSON.stringify(leak)).not.toContain(canary);
  });

  it('redacts a Secret object and a secret-shaped key inside a post', async () => {
    const { activity } = setup();
    const e = await activity.recorder.record(me, { kind: 'post', actionId: 'a', actionKind: 'comment', surface: 's', result: 'succeeded', authorization: `Bearer ${'Zz9'.repeat(8)}` } as unknown as ActivityData);
    expect(JSON.stringify(e)).not.toContain('Zz9Zz9');
  });
});

describe('reading Activity @AC-F00-8.5', () => {
  async function fill() {
    const s = setup();
    const { activity, clock } = s;
    await activity.recordSync(me, sync); // 10:00
    clock.t += 60_000;
    await activity.recordRun(me, finished(), 'pr-1'); // 10:01
    clock.t += 60_000;
    await activity.recorder.record(me, { kind: 'post', actionId: 'a1', actionKind: 'vote', surface: 'review-header', result: 'succeeded' }, 'pr-1'); // 10:02
    clock.t += 60_000;
    await activity.recorder.record(me, { kind: 'post', actionId: 'a2', actionKind: 'comment', surface: 'review-header', result: 'failed' }, 'pr-2'); // 10:03
    await activity.recordSync(other, sync);
    return s;
  }

  it('lists newest first, only the owner own entries', async () => {
    const { activity } = await fill();
    const all = await activity.query.list(me, { limit: 10 });
    expect(all.map((e) => e.data.kind)).toEqual(['post', 'post', 'agent-run', 'sync']);
    expect(all.every((e) => e.owner.id === 'me')).toBe(true);
    expect((await activity.query.list(other, { limit: 10 })).length).toBe(1);
  });

  it('filters by kind, PR or source, and date, and limits', async () => {
    const { activity, clock } = await fill();
    expect((await activity.query.list(me, { kinds: ['post'], limit: 10 })).length).toBe(2);
    expect((await activity.query.list(me, { subject: 'pr-1', limit: 10 })).map((e) => e.data.kind)).toEqual(['post', 'agent-run']);
    expect((await activity.query.list(me, { subject: 'gh:github.com', limit: 10 })).length).toBe(1);
    const t0 = Date.UTC(2026, 11, 16, 10, 0);
    expect((await activity.query.list(me, { from: t0 + 60_000, to: t0 + 120_000, limit: 10 })).map((e) => e.data.kind)).toEqual(['agent-run']);
    expect((await activity.query.list(me, { limit: 2 })).length).toBe(2);
    expect(clock.t).toBeGreaterThan(t0);
  });

  it('totals the day: finished runs, their cost, and posts that succeeded', async () => {
    const { activity, clock } = await fill();
    expect(await activity.query.dailyTotals(me, '2026-12-16')).toEqual({ runs: 1, costMicros: 42_000, posts: 1 });
    expect(await activity.query.dailyTotals(me, '2026-12-15')).toEqual({ runs: 0, costMicros: 0, posts: 0 });
    clock.t += 24 * 3_600_000;
    await activity.recordRun(me, finished({ runId: 'r2', costMicros: 8_000 }));
    expect(await activity.query.dailyTotals(me, '2026-12-17')).toEqual({ runs: 1, costMicros: 8_000, posts: 0 });
  });

  it('refuses a duplicate id: an entry is never rewritten', async () => {
    const store = createMemoryActivityStore();
    const row: ActivityRow = { id: 'x', ownerId: 'me', kind: 'system', at: 1, subject: null, summary: 's', why: null, actionId: null, runId: null, costMicros: null, durationMs: null, correlation: '{}', data: '{}' };
    await store.append(row);
    await expect(store.append(row)).rejects.toThrow(/already exists/);
  });
});

describe('the table the SQLite adapter will implement', () => {
  it('has one column per row field, in order, and the indexes the queries need', () => {
    const fields = ['id', 'ownerId', 'kind', 'at', 'subject', 'summary', 'why', 'actionId', 'runId', 'costMicros', 'durationMs', 'correlation', 'data'];
    expect(ACTIVITY_COLUMNS).toEqual(fields.map((f) => f.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)));
    for (const column of ACTIVITY_COLUMNS) expect(ACTIVITY_SCHEMA).toMatch(new RegExp(`\\b${column} `));
    expect(ACTIVITY_SCHEMA).toContain('CREATE INDEX activity_by_time ON activity_entry(owner_id, at)');
    expect(ACTIVITY_SCHEMA).toContain('CREATE INDEX activity_by_subject ON activity_entry(subject, at)');
  });
});
