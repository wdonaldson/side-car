import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type {
  ActionContext, ActionKind, ActionRequest, ActivityData, ActivityEntry, ActivityRecorder, CompiledCriterion,
  ConnectorWrites, Criterion, PrKey, Principal, ReviewInput, RunEvent, RunOutcome, Ulid,
} from '@prdash/contracts';
import { ACTION_KINDS } from '@prdash/shared';
import * as publicSurface from '../index.js';
import { createActions, type Actions } from '../actions.js';

const pr = 'gh:github.com/acme/api#7' as PrKey;
const principal: Principal = { id: '01TESTTESTTESTTESTTESTTEST' as Ulid, kind: 'local' };
const SESSION = 'session-a';

interface Call { op: string; ctx: ActionContext; args: unknown[] }

/** A connector write port that records every call. */
function fakeWrites(opts: { failWith?: string } = {}): { writes: ConnectorWrites; calls: Call[] } {
  const calls: Call[] = [];
  const rec = <T>(op: string, result: T) => (ctx: ActionContext, ...args: unknown[]): Promise<T> => {
    calls.push({ op, ctx, args });
    return opts.failWith === undefined ? Promise.resolve(result) : Promise.reject(new Error(opts.failWith));
  };
  const writes = {
    vote: rec('vote', { platformRef: 'ref-vote' }), comment: rec('comment', { platformRef: 'ref-comment' }), reply: rec('reply', { platformRef: 'ref-reply' }),
    setThreadState: rec('setThreadState', undefined), merge: rec('merge', undefined), setAutoMerge: rec('setAutoMerge', undefined),
    setReviewers: rec('setReviewers', undefined), setAssignee: rec('setAssignee', undefined), setLabels: rec('setLabels', undefined),
    close: rec('close', undefined), rerunChecks: rec('rerunChecks', undefined),
  } as unknown as ConnectorWrites;
  return { writes, calls };
}

function setup(opts: { failWith?: string } = {}): { actions: Actions; calls: Call[]; posts: ActivityData[]; clock: { t: number } } {
  const { writes, calls } = fakeWrites(opts);
  const posts: ActivityData[] = [];
  const recorder: ActivityRecorder = {
    record: (_who, data) => {
      posts.push(data);
      return Promise.resolve({} as ActivityEntry);
    },
  };
  const clock = { t: 1_000_000 };
  const actions = createActions({ writes: () => writes, recorder, principal, now: () => clock.t, ttlMs: 60_000 });
  return { actions, calls, posts, clock };
}

const comment = (body = 'looks fine'): ActionRequest => ({ kind: 'comment', prKey: pr, params: { body } });
const intentFor = (kind: ActionKind = 'comment') => ({ kind, pr, surface: 'review-header', key: 'c' });

describe('the write path accepts only a valid action id @AC-F00-4.2', () => {
  it('rejects a write with no ActionContext, and writes nothing @TM-WRITE-PATH', async () => {
    const { actions, calls, posts } = setup();
    for (const ctx of [undefined, null]) {
      const out = await actions.service.perform(ctx as unknown as ActionContext, comment());
      expect(out.kind).toBe('refused');
    }
    expect(calls).toEqual([]);
    expect(posts).toEqual([]);
  });

  it('rejects a forged ActionContext, even one with every field @TM-WRITE-PATH', async () => {
    const { actions, calls } = setup();
    const forged = { actionId: 'x' as Ulid, principal, surface: 'forged', confirmedAt: 1, __brand: Symbol('forged') } as unknown as ActionContext;
    const out = await actions.service.perform(forged, comment());
    expect(out).toMatchObject({ kind: 'refused', reason: expect.stringContaining('not issued') });
    expect(calls).toEqual([]);
  });

  it('refuses an action id that was never minted, or is missing @TM-WRITE-PATH', async () => {
    const { actions, calls } = setup();
    expect(await actions.act('01NEVERMINTED', SESSION, comment())).toEqual({ ok: false, reason: 'unknown' });
    expect(await actions.act(undefined, SESSION, comment())).toEqual({ ok: false, reason: 'unknown' });
    expect(calls).toEqual([]);
  });

  it('performs one write for one intent, through the connector, and records the post @TM-WRITE-PATH', async () => {
    const { actions, calls, posts } = setup();
    const { actionId } = actions.mintIntent(SESSION, { ...intentFor(), headSha: 'abc123' });
    const res = await actions.act(actionId, SESSION, comment('ship it'));
    expect(res).toEqual({ ok: true, outcome: { kind: 'succeeded', platformRef: 'ref-comment' } });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ op: 'comment', args: [pr, 'ship it'] });
    expect(calls[0]?.ctx).toMatchObject({ actionId, surface: 'review-header', key: 'c', headSha: 'abc123', principal });
    expect(posts).toEqual([{ kind: 'post', actionId, actionKind: 'comment', surface: 'review-header', key: 'c', result: 'succeeded' }]);
  });

  it('refuses a reused action id and writes once @TM-WRITE-PATH', async () => {
    const { actions, calls } = setup();
    const { actionId } = actions.mintIntent(SESSION, intentFor());
    expect((await actions.act(actionId, SESSION, comment())).ok).toBe(true);
    expect(await actions.act(actionId, SESSION, comment())).toEqual({ ok: false, reason: 'used' });
    expect(calls).toHaveLength(1);
  });

  it('refuses a reused ActionContext at the service @TM-WRITE-PATH', async () => {
    const { actions, calls } = setup();
    const { actionId } = actions.mintIntent(SESSION, intentFor());
    const redeemed = actions.redeem(actionId, SESSION, { kind: 'comment', pr });
    if (!redeemed.ok) throw new Error('expected a context');
    expect((await actions.service.perform(redeemed.ctx, comment())).kind).toBe('succeeded');
    expect(await actions.service.perform(redeemed.ctx, comment())).toMatchObject({ kind: 'refused', reason: expect.stringContaining('already used') });
    expect(calls).toHaveLength(1);
  });

  it('refuses an expired action id @TM-WRITE-PATH', async () => {
    const { actions, calls, clock } = setup();
    const { actionId, expiresAt } = actions.mintIntent(SESSION, intentFor());
    expect(expiresAt).toBe(clock.t + 60_000);
    clock.t += 60_001;
    expect(await actions.act(actionId, SESSION, comment())).toEqual({ ok: false, reason: 'expired' });
    expect(calls).toEqual([]);
  });

  it('refuses another session\'s action id, and leaves it usable by its owner @TM-WRITE-PATH', async () => {
    const { actions, calls } = setup();
    const { actionId } = actions.mintIntent(SESSION, intentFor());
    expect(await actions.act(actionId, 'session-b', comment())).toEqual({ ok: false, reason: 'foreign' });
    expect(calls).toEqual([]);
    expect((await actions.act(actionId, SESSION, comment())).ok).toBe(true);
  });

  it('refuses an id used for a different kind of write or a different PR @TM-WRITE-PATH', async () => {
    const { actions, calls } = setup();
    const { actionId } = actions.mintIntent(SESSION, intentFor('comment'));
    expect(await actions.act(actionId, SESSION, { kind: 'close', prKey: pr, params: {} })).toEqual({ ok: false, reason: 'mismatch' });
    expect(await actions.act(actionId, SESSION, { kind: 'comment', prKey: 'gh:github.com/acme/api#8' as PrKey, params: { body: 'x' } })).toEqual({ ok: false, reason: 'mismatch' });
    expect(calls).toEqual([]);
  });

  it('needs the confirmation the user saw for a vote, merge, auto-merge or reviewer change @TM-WRITE-PATH', async () => {
    const { actions } = setup();
    for (const kind of ['vote', 'merge', 'auto-merge', 'reviewers'] as const) {
      expect(() => actions.mintIntent(SESSION, intentFor(kind)), kind).toThrow(/confirmation/);
    }
    const ok = actions.mintIntent(SESSION, { ...intentFor('vote'), confirmationText: 'Approve: the author and reviewers see it; it can be withdrawn.' });
    const redeemed = actions.redeem(ok.actionId, SESSION, { kind: 'vote', pr });
    expect(redeemed.ok && redeemed.ctx.confirmedAt).toBe(1_000_000);
    expect(redeemed.ok && redeemed.ctx.confirmationText).toContain('Approve');
  });

  it('refuses a vote whose ActionContext carries no confirmation, even if it was issued @TM-WRITE-PATH', async () => {
    const { actions, calls } = setup();
    const { actionId } = actions.mintIntent(SESSION, intentFor('comment'));
    const redeemed = actions.redeem(actionId, SESSION, { kind: 'comment', pr });
    if (!redeemed.ok) throw new Error('expected a context');
    const out = await actions.service.perform(redeemed.ctx, { kind: 'vote', prKey: pr, params: { vote: 'approve' } });
    expect(out).toMatchObject({ kind: 'refused', reason: expect.stringContaining('confirmation') });
    expect(calls).toEqual([]);
  });

  it('spends the id even when the connector fails, and records the failure @TM-WRITE-PATH', async () => {
    const { actions, posts } = setup({ failWith: 'platform said no' });
    const { actionId } = actions.mintIntent(SESSION, intentFor());
    expect(await actions.act(actionId, SESSION, comment())).toEqual({ ok: true, outcome: { kind: 'failed', error: 'platform said no', retryable: false } });
    expect(posts[0]).toMatchObject({ kind: 'post', result: 'failed' });
    expect(await actions.act(actionId, SESSION, comment())).toEqual({ ok: false, reason: 'used' });
  });

  it('limits pending ids per session @TM-WRITE-PATH', () => {
    const { actions } = setup();
    for (let i = 0; i < 200; i++) actions.mintIntent(SESSION, intentFor());
    expect(() => actions.mintIntent(SESSION, intentFor())).toThrow(/too many/);
    expect(() => actions.mintIntent('session-b', intentFor())).not.toThrow();
  });

  it('caps one batch at 5 approvals, in code @TM-WRITE-PATH', async () => {
    const { actions, calls } = setup();
    const { actionId } = actions.mintIntent(SESSION, { ...intentFor('vote'), confirmationText: 'Approve 6 PRs' });
    const redeemed = actions.redeem(actionId, SESSION, { kind: 'vote', pr });
    if (!redeemed.ok) throw new Error('expected a context');
    const reqs: ActionRequest[] = Array.from({ length: 6 }, (_, i) => ({ kind: 'vote', prKey: `gh:github.com/acme/api#${i + 1}` as PrKey, params: { vote: 'approve' } }));
    const out = await actions.service.performBatch(redeemed.ctx, reqs);
    expect(out.filter((o) => o.kind === 'succeeded')).toHaveLength(5);
    expect(out[5]).toMatchObject({ kind: 'refused', reason: expect.stringContaining('5') });
    expect(calls).toHaveLength(5);
  });
});

describe('background code cannot obtain or forge an action id @AC-F00-4.2', () => {
  it('shows only route handlers from the section\'s public surface @TM-WRITE-PATH', () => {
    expect(Object.keys(publicSurface).sort()).toEqual(['actionHandlers']);
  });

  it('keeps ActionKind in step with the API schema @TM-WRITE-PATH', () => {
    expectTypeOf<(typeof ACTION_KINDS)[number]>().toEqualTypeOf<ActionKind>();
    expect([...ACTION_KINDS].sort()).toHaveLength(14);
  });

  it('does not compile a hand-written ActionContext @TM-WRITE-PATH', () => {
    // @ts-expect-error the brand is a type with no value outside `actions`; a string literal is not it
    const literal: ActionContext = { actionId: 'a' as Ulid, principal, surface: 's', __brand: 'action-context' };
    // @ts-expect-error a context with no brand at all is not an ActionContext either
    const unbranded: ActionContext = { actionId: 'a' as Ulid, principal, surface: 's' };
    expect([literal, unbranded]).toHaveLength(2);
  });

  it('does not compile a connector write without a context @TM-WRITE-PATH', () => {
    const w = fakeWrites().writes;
    // @ts-expect-error every write takes an ActionContext first
    void w.comment(pr, 'no context');
    // @ts-expect-error a plain object is not one
    void w.close({ actionId: 'a' }, pr);
  });

  /** True when a value of type U can be reached by walking the properties, elements, parameters and results of T. */
  type Reaches<T, U, D extends unknown[] = []> = T extends unknown
    ? D['length'] extends 7 ? false
      : 0 extends 1 & T ? false // `any` says nothing
      : [T] extends [U] ? true
      : T extends string | number | boolean | bigint | symbol | null | undefined ? false // includes branded strings
      : T extends readonly (infer E)[] ? Reaches<E, U, [...D, 1]>
      : T extends (...args: infer A) => infer R ? Reaches<A[number] | R, U, [...D, 1]>
      : T extends object ? (true extends { [K in keyof T]: Reaches<T[K], U, [...D, 1]> }[keyof T] ? true : false)
      : false
    : never;
  type ReachesWrites<T> = true extends Reaches<T, ConnectorWrites> | Reaches<T, ActionContext> ? true : false;

  it('gives an agent run, its events and its output no way to a write port or a context @TM-WRITE-PATH', () => {
    expectTypeOf<ReachesWrites<{ w: ConnectorWrites }>>().toEqualTypeOf<true>(); // the check can see one
    expectTypeOf<ReachesWrites<{ deep: { list: ((c: ActionContext) => void)[] } }>>().toEqualTypeOf<true>();
    expectTypeOf<ReachesWrites<ReviewInput>>().toEqualTypeOf<false>();
    expectTypeOf<ReachesWrites<RunOutcome>>().toEqualTypeOf<false>();
    expectTypeOf<ReachesWrites<RunEvent>>().toEqualTypeOf<false>();
  });

  it('gives a criterion no post field and no way to a write port or a context @TM-WRITE-PATH', () => {
    expectTypeOf<ReachesWrites<Criterion>>().toEqualTypeOf<false>();
    expectTypeOf<ReachesWrites<CompiledCriterion>>().toEqualTypeOf<false>();
    expectTypeOf<Criterion>().not.toHaveProperty('post');
    expectTypeOf<Criterion>().not.toHaveProperty('action');
  });

  /** Interim for the dependency-cruiser rule (#112): who may name the write port, the context or `.writes`. */
  it('lets only `actions` and the contracts package name the write port or a context @TM-WRITE-IMPORT', () => {
    const root = fileURLToPath(new URL('../../../../../', import.meta.url));
    // The fakes in the test tree implement the contracts (a fake connector is the write port), so they name it. No section calls them.
    const allowed = ['server/src/sections/actions/', 'packages/contracts/', 'server/test/fakes/'];
    const skip = new Set(['node_modules', 'dist', '.git', '.claude', 'coverage', 'playwright-report', 'test-results']);
    const offenders: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        if (skip.has(name)) continue;
        const path = join(dir, name);
        if (statSync(path).isDirectory()) {
          walk(path);
          continue;
        }
        const rel = relative(root, path).split(sep).join('/');
        if (!/\.tsx?$/.test(name) || allowed.some((a) => rel.startsWith(a)) || rel.startsWith('scripts/')) continue;
        const text = readFileSync(path, 'utf8');
        if (/\bConnectorWrites\b|\bActionContext\b|\.writes\b|\bwrites\s*\}\s*=/.test(text)) offenders.push(rel);
        if (/sections\/actions\/(?!index)[a-z-]+\.js/.test(text)) offenders.push(`${rel} (deep import into actions)`);
      }
    };
    for (const top of ['server', 'web', 'packages', 'mocks', 'e2e']) walk(join(root, top));
    expect(offenders).toEqual([]);
  });
});
