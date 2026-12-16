import type { Clock, ConnectorWrites, PrKey, Principal, Ulid } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { createActivity, createMemoryActivityStore } from '../../activity/index.js';
import { createActions } from '../actions.js';

// AC-F00-8.5: a post is visible in Activity with the click that caused it. This runs the write path against the real
// Activity section (in-memory store), not a stub recorder.

const pr = 'gh:github.com/acme/api#7' as PrKey;
const principal: Principal = { id: '01TESTTESTTESTTESTTESTTEST' as Ulid, kind: 'local' };
const canary = `ghp_${'a1B2'.repeat(9)}`;

function setup(fail?: string) {
  const clock = { t: Date.UTC(2026, 11, 16, 9, 30) };
  let n = 0;
  const c: Clock = { now: () => clock.t, localDay: (at = clock.t) => new Date(at).toISOString().slice(0, 10) };
  const activity = createActivity({ store: createMemoryActivityStore(), clock: c, ids: { ulid: () => `ACT${++n}` as Ulid } });
  const writes = {
    comment: () => (fail === undefined ? Promise.resolve({ platformRef: 'ref-1', url: 'https://example.test/c/1' }) : Promise.reject(new Error(fail))),
  } as unknown as ConnectorWrites;
  const actions = createActions({ writes: () => writes, recorder: activity.recorder, principal, now: () => clock.t, ttlMs: 60_000 });
  return { actions, activity };
}

const intent = { kind: 'comment' as const, pr, surface: 'review-header', key: 'c', confirmationText: 'Comment on acme/api #7; the author is notified' };

describe('posts are recorded in Activity @AC-F00-8.5 @TM-ACT-RECORD', () => {
  it('shows what was posted, when, which click caused it, and the confirmation the user saw', async () => {
    const { actions, activity } = setup();
    const { actionId } = actions.mintIntent('s1', intent);
    await actions.act(actionId, 's1', { kind: 'comment', prKey: pr, params: { body: 'ship it' } });
    const [e, ...rest] = await activity.query.list(principal, { kinds: ['post'], limit: 10 });
    expect(rest).toEqual([]);
    expect(e).toMatchObject({
      summary: 'Posted comment from review-header',
      why: `click ${actionId} on review-header, key c`,
      at: Date.UTC(2026, 11, 16, 9, 30),
      owner: principal,
      correlation: { actionId, principalId: principal.id },
      data: { kind: 'post', actionId, actionKind: 'comment', surface: 'review-header', key: 'c', result: 'succeeded' },
    });
  });

  it('records a failed post as failed, with the same click', async () => {
    const { actions, activity } = setup('platform said no');
    const { actionId } = actions.mintIntent('s1', intent);
    await actions.act(actionId, 's1', { kind: 'comment', prKey: pr, params: { body: 'x' } });
    const [e] = await activity.query.list(principal, { limit: 10 });
    expect(e).toMatchObject({ summary: 'Failed to post comment from review-header', data: { result: 'failed', actionId } });
    expect(await activity.query.dailyTotals(principal, '2026-12-16')).toEqual({ runs: 0, costMicros: 0, posts: 0 });
  });

  it('counts a succeeded post in the day totals', async () => {
    const { actions, activity } = setup();
    const { actionId } = actions.mintIntent('s1', intent);
    await actions.act(actionId, 's1', { kind: 'comment', prKey: pr, params: { body: 'x' } });
    expect((await activity.query.dailyTotals(principal, '2026-12-16')).posts).toBe(1);
  });

  it('never stores a token that was typed into the confirmation text @TM-SECRET-LOG', async () => {
    const { actions, activity } = setup();
    const { actionId } = actions.mintIntent('s1', { ...intent, confirmationText: `Comment; token ${canary} pasted by mistake` });
    await actions.act(actionId, 's1', { kind: 'comment', prKey: pr, params: { body: 'x' } });
    const all = await activity.query.list(principal, { limit: 10 });
    expect(JSON.stringify(all)).not.toContain(canary);
    expect(JSON.stringify(all)).toContain('[secret]');
  });
});
