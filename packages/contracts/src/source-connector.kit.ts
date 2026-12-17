// Contract test kit for SourceConnector (ADR-0013). Run it against every connector: GitHub,
// Azure DevOps and the fake platform. It imports vitest, so only test files import it: it is
// not exported from the barrel and is reachable as `@prdash/contracts/kits/source-connector`.

import { Secret, TOKEN_PATTERNS } from '@prdash/core';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ActionContext } from './actions.js';
import { collect, expectRegistersAtHostVersion, isAsyncIterable } from './kit-support.js';
import { connectorErrorProblems, involvementHitProblems, pullRequestDetailProblems } from './source-connector-shapes.kit.js';
import type { PrKey, Principal, Ulid } from './storage.js';
import {
  SOURCE_CONNECTOR_CONTRACT_VERSION,
  type ConnectorReads,
  type ConnectorWrites,
  type SourceConnector,
  type SourceRef,
  type TokenSource,
} from './source-connector.js';

/** A part of the contract a connector may not have built yet: PR detail, change hints, involvement searches, ownership rules, or performing writes. */
export type KitPart = 'detail' | 'changes' | 'involvement' | 'ownership' | 'writes';

/** What the kit needs from a connector instance, supplied by the factory. */
export interface ConnectorUnderTest {
  connector: SourceConnector;
  src: SourceRef;
  /** A PR the connector can read and write to. */
  prKey: PrKey;
  /** The natural key of the repo that PR is in (`gh:github.com/acme/api`): the one scope the kit hands the poller and the searches. */
  scope: string;
  /** A key for a PR that does not exist; with it the kit proves a missing PR rejects with `not-found`. */
  missingPrKey?: PrKey;
  /** Makes the platform refuse further reads as rate limited; with it the kit proves the error carries the retry time and the budget reads zero. */
  exhaustBudget?: () => void;
  /** A file readable at that sha. */
  file: { repo: string; sha: string; path: string };
  /** A thread on that PR; without it the reply and resolve checks are skipped. */
  threadId?: string;
  /** A merge method the platform accepts; default `squash`. */
  mergeMethod?: string;
  /**
   * Parts of the connector that are not built yet, while it lands in slices (F01 builds the GitHub connector over several
   * tasks). The kit skips those parts' tests and says so in the test names; a connector with nothing unfinished runs all
   * of them, and `server/test/registered-contracts.test.ts` is where a registered connector must declare what is left.
   */
  unfinished?: readonly KitPart[];
  /**
   * The fake token the kit gives the connector, when the platform only knows tokens of its own shape (the mocks accept
   * `mock-...` only). It must be unmistakably fake: the kit proves it never comes back out of any result or error.
   */
  canary?: string;
  /** Platform writes made so far. With it the kit proves a refused or read-only call wrote nothing. */
  writeCount?: () => number;
}

/** Called once per test: each test gets a fresh, unmodified platform. */
export type ConnectorFactory = () => ConnectorUnderTest | Promise<ConnectorUnderTest>;

const READS: Record<keyof ConnectorReads, true> = {
  discover: true, changeSource: true, involvement: true, getPrDetail: true, getFileContent: true,
  getOwnershipRules: true, getIdentity: true, listTeams: true, rateBudget: true,
};
const WRITES: Record<keyof ConnectorWrites, true> = {
  vote: true, comment: true, reply: true, setThreadState: true, merge: true, setAutoMerge: true,
  setReviewers: true, setAssignee: true, setLabels: true, close: true, rerunChecks: true,
};
const WRITE_NAMES = Object.keys(WRITES) as (keyof ConnectorWrites)[];
const NEEDS_THREAD = new Set<keyof ConnectorWrites>(['reply', 'setThreadState']);

// A clearly fake canary: it must never come back out of a connector.
const CANARY = 'canary-token-do-not-use-0000';
const tokensFor = (canary: string): TokenSource => ({ getToken: () => Promise.resolve(new Secret(canary)) });

/**
 * Proof that a person asked: only `actions` mints these in production. The kit builds one by
 * hand so it can exercise the write port.
 */
const kitContext = (): ActionContext => ({
  actionId: '01KITKITKITKITKITKITKITKIT' as Ulid,
  principal: { id: '01KITKITKITKITKITKITKITKIT' as Ulid, kind: 'local' } satisfies Principal,
  surface: 'contract-kit',
  confirmedAt: Date.now(),
  __brand: Symbol('contract-kit') as never,
});

export function sourceConnectorContract(name: string, factory: ConnectorFactory): void {
  describe(`SourceConnector contract: ${name}`, () => {
    let fx: ConnectorUnderTest;
    let reads: ConnectorReads;
    let writes: ConnectorWrites;
    let canary = CANARY;
    const todo = (part: KitPart): boolean => fx.unfinished?.includes(part) === true;
    beforeEach(async () => {
      fx = await factory();
      canary = fx.canary ?? CANARY;
      ({ reads, writes } = fx.connector.create(fx.src, tokensFor(canary)));
    });

    describe('identity and capabilities', () => {
      it('registers at the host contract version', () => {
        expectRegistersAtHostVersion(fx.connector, 'source-connector', SOURCE_CONNECTOR_CONTRACT_VERSION);
        expect(fx.connector.platform).toMatch(/\S/);
      });

      it('declares well-formed capabilities', () => {
        const c = fx.connector.capabilities;
        expect(c.voteKinds.length).toBeGreaterThan(0);
        for (const v of c.voteKinds) expect(typeof v).toBe('string');
        expect(['all', 'actions-only', 'none']).toContain(c.rerunChecks);
        expect(typeof c.autoMerge).toBe('boolean');
        expect(typeof c.iterations).toBe('boolean');
        expect(['codeowners', 'path-policy', 'none']).toContain(c.ownershipSource);
      });
    });

    describe('reads', () => {
      it('exposes every read and no write on the reads port', () => {
        for (const m of Object.keys(READS)) expect(typeof (reads as unknown as Record<string, unknown>)[m], m).toBe('function');
        for (const m of WRITE_NAMES) expect((reads as unknown as Record<string, unknown>)[m], m).toBeUndefined();
      });

      it('discovers scope nodes', async () => {
        const nodes = await collect(reads.discover(fx.src));
        expect(nodes.length).toBeGreaterThan(0);
        for (const n of nodes) {
          expect(['org', 'repo']).toContain(n.level);
          for (const f of [n.platformId, n.naturalKey, n.name]) expect(f).toMatch(/\S/);
        }
      });

      it('says who the credential is', async () => {
        const id = await reads.getIdentity();
        expect(id.login).toMatch(/\S/);
        expect(id.platformUserId).toMatch(/\S/);
        expect(['person', 'service', 'bot']).toContain(id.kind);
      });

      it('reports a rate budget', () => {
        const b = reads.rateBudget();
        expect(Number.isFinite(b.remaining)).toBe(true);
        expect(b.remaining).toBeGreaterThanOrEqual(0);
        expect(Number.isFinite(b.resetAt)).toBe(true);
      });

      it('returns PR detail for the PR asked for', async (t) => {
        if (fx.unfinished?.includes('detail') === true) t.skip();
        const d = await reads.getPrDetail(fx.prKey);
        expect(d.prKey).toBe(fx.prKey);
        expect(pullRequestDetailProblems(d)).toEqual([]);
      });

      it('rejects a PR that does not exist with a not-found error', async (t) => {
        if (fx.unfinished?.includes('detail') === true) t.skip();
        if (fx.missingPrKey === undefined) t.skip();
        const e = await reads.getPrDetail(fx.missingPrKey as PrKey).then(() => undefined, (err: unknown) => err);
        expect(connectorErrorProblems(e, canary)).toEqual([]);
        expect((e as { code: string }).code).toBe('not-found');
      });

      it('returns file content as bytes', async () => {
        const bytes = await reads.getFileContent(fx.file.repo, fx.file.sha, fx.file.path);
        expect(bytes).toBeInstanceOf(Uint8Array);
      });

      it('lists ownership rules, none when the platform has no ownership source', async (t) => {
        if (fx.unfinished?.includes('ownership') === true) t.skip();
        const rules = await reads.getOwnershipRules(fx.file.repo, fx.file.sha);
        expect(Array.isArray(rules)).toBe(true);
        if (fx.connector.capabilities.ownershipSource === 'none') expect(rules).toEqual([]);
        for (const [i, r] of rules.entries()) {
          expect(r.pattern, `rules[${i}].pattern`).toMatch(/\S/);
          expect(Array.isArray(r.owners), `rules[${i}].owners`).toBe(true);
          expect(['codeowners', 'path-policy'], `rules[${i}].source`).toContain(r.source);
          expect(Number.isInteger(r.order), `rules[${i}].order`).toBe(true);
          expect(typeof r.required, `rules[${i}].required`).toBe('boolean');
        }
      });

      it('lists teams as an async iterable of well-formed teams', async () => {
        const it = reads.listTeams(fx.src.baseUrl);
        expect(isAsyncIterable(it)).toBe(true);
        for (const t of await collect(it)) {
          expect(t.platformId).toMatch(/\S/);
          expect(t.name).toMatch(/\S/);
          expect(['team', 'group']).toContain(t.kind);
        }
      });

      it('gives identity fields only as strings and booleans', async () => {
        const id = await reads.getIdentity();
        for (const k of ['email', 'displayName'] as const) if (id[k] !== undefined) expect(typeof id[k], k).toBe('string');
        for (const k of ['emailVerified', 'groupsReadable'] as const) if (id[k] !== undefined) expect(typeof id[k], k).toBe('boolean');
      });

      it('gives scopes as names and an expiry as a time, and nothing that looks like a credential', async () => {
        const id = await reads.getIdentity();
        if (id.scopes !== undefined) {
          expect(Array.isArray(id.scopes)).toBe(true);
          for (const s of id.scopes) {
            expect(typeof s).toBe('string');
            expect(s).toMatch(/^\S{1,64}$/);
          }
        }
        if (id.tokenExpiresAt !== undefined) expect(Number.isFinite(id.tokenExpiresAt) && id.tokenExpiresAt > 0).toBe(true);
        const text = JSON.stringify(id);
        expect(text).not.toContain(canary);
        for (const { name, pattern } of TOKEN_PATTERNS) expect(text.match(new RegExp(pattern.source, pattern.flags)), name).toBeNull();
      });

      it('gives a change source that stops when aborted', async (t) => {
        if (fx.unfinished?.includes('changes') === true) t.skip();
        const source = reads.changeSource(fx.src, [fx.scope]);
        expect(source.sourceId).toMatch(/\S/);
        const abort = new AbortController();
        abort.abort();
        expect(await collect(source.poll(abort.signal))).toEqual([]);
      });

      it('yields change hints, one per PR, naming the PR and its update time', async (t) => {
        if (fx.unfinished?.includes('changes') === true) t.skip();
        const hints = await collect(reads.changeSource(fx.src, [fx.scope]).poll(new AbortController().signal));
        const keys = new Set<string>();
        for (const e of hints) {
          expect(e.kind).toBe('pr.updated');
          expect(e.prKey).toMatch(/\S/);
          expect(e.eventKey).toMatch(/^upd:/);
          expect(keys.has(e.eventKey), `duplicate hint ${e.eventKey}`).toBe(false);
          keys.add(e.eventKey);
        }
      });

      it('reads change hints from a cursor: none after every update, and the same hints from the beginning of time', async (t) => {
        if (fx.unfinished?.includes('changes') === true) t.skip();
        const signal = new AbortController().signal;
        const all = await collect(reads.changeSource(fx.src, [fx.scope]).poll(signal));
        expect(await collect(reads.changeSource(fx.src, [fx.scope], Date.UTC(9999, 0, 1)).poll(signal))).toEqual([]);
        const fromStart = await collect(reads.changeSource(fx.src, [fx.scope], 0).poll(signal));
        for (const e of all) expect(fromStart.map((x) => x.eventKey), e.eventKey).toContain(e.eventKey);
      });

      it('reads only the scopes it is given: none in, nothing out, and no write', async () => {
        const before = fx.writeCount?.() ?? 0;
        if (!todo('changes')) expect(await collect(reads.changeSource(fx.src, []).poll(new AbortController().signal))).toEqual([]);
        if (!todo('involvement')) expect(await collect(reads.involvement(fx.src, [], new AbortController().signal))).toEqual([]);
        expect(fx.writeCount?.() ?? 0).toBe(before);
      });

      it('finds the PRs the user is involved in, each with at least one reason', async (t) => {
        if (fx.unfinished?.includes('involvement') === true) t.skip();
        const hits = await collect(reads.involvement(fx.src, [fx.scope], new AbortController().signal));
        for (const h of hits) expect(involvementHitProblems(h)).toEqual([]);
        const abort = new AbortController();
        abort.abort();
        expect(await collect(reads.involvement(fx.src, [fx.scope], abort.signal))).toEqual([]);
      });

      it('says when it is rate limited, with the time to retry and no credential in the message', async (t) => {
        if (fx.exhaustBudget === undefined) t.skip();
        (fx.exhaustBudget as () => void)();
        const probe = todo('detail') ? collect(reads.discover(fx.src)) : reads.getPrDetail(fx.prKey);
        const e = await probe.then(() => undefined, (err: unknown) => err);
        expect(connectorErrorProblems(e, canary)).toEqual([]);
        expect((e as { code: string }).code).toBe('rate-limited');
        expect(reads.rateBudget().remaining).toBe(0);
      });

      it('never returns the token and never writes', async () => {
        const seen = [
          await collect(reads.discover(fx.src)),
          await reads.getIdentity(),
          todo('detail') ? null : await reads.getPrDetail(fx.prKey),
          await reads.getFileContent(fx.file.repo, fx.file.sha, fx.file.path),
          todo('ownership') ? null : await reads.getOwnershipRules(fx.file.repo, fx.file.sha),
          await collect(reads.listTeams(fx.src.baseUrl)),
          todo('involvement') ? null : await collect(reads.involvement(fx.src, [fx.scope], new AbortController().signal)),
          todo('changes') ? null : await collect(reads.changeSource(fx.src, [fx.scope]).poll(new AbortController().signal)),
          reads.rateBudget(),
        ];
        expect(JSON.stringify(seen)).not.toContain(canary);
        if (fx.writeCount) expect(fx.writeCount()).toBe(0);
      });
    });

    describe('write port, only behind an ActionContext', () => {
      const call = (name: keyof ConnectorWrites, ctx: ActionContext | undefined): Promise<unknown> =>
        Promise.resolve().then(async () => {
          const w = writes;
          const c = ctx as ActionContext;
          const pr = fx.prKey;
          const login = (await reads.getIdentity()).login;
          const thread = fx.threadId ?? 'missing-thread';
          switch (name) {
            case 'vote': return w.vote(c, pr, fx.connector.capabilities.voteKinds[0] ?? 'comment');
            case 'comment': return w.comment(c, pr, 'contract kit comment');
            case 'reply': return w.reply(c, thread, 'contract kit reply');
            case 'setThreadState': return w.setThreadState(c, thread, true);
            case 'merge': return w.merge(c, pr, fx.mergeMethod ?? 'squash');
            case 'setAutoMerge': return w.setAutoMerge(c, pr, true);
            case 'setReviewers': return w.setReviewers(c, pr, [login], []);
            case 'setAssignee': return w.setAssignee(c, pr, login);
            case 'setLabels': return w.setLabels(c, pr, ['contract-kit']);
            case 'close': return w.close(c, pr);
            case 'rerunChecks': return w.rerunChecks(c, pr);
          }
        });

      it('exposes every write', () => {
        for (const m of WRITE_NAMES) expect(typeof writes[m], m).toBe('function');
      });

      for (const name of WRITE_NAMES) {
        it(`${name} refuses without an ActionContext and writes nothing @TM-WRITE-CTX`, async () => {
          await expect(call(name, undefined)).rejects.toThrow();
          if (fx.writeCount) expect(fx.writeCount()).toBe(0);
        });

        it(`${name} performs with an ActionContext, or refuses what the capabilities rule out`, async (t) => {
          if (todo('writes') || (NEEDS_THREAD.has(name) && fx.threadId === undefined)) t.skip();
          const caps = fx.connector.capabilities;
          const unsupported =
            (name === 'setAutoMerge' && !caps.autoMerge) || (name === 'rerunChecks' && caps.rerunChecks === 'none');
          if (unsupported) {
            await expect(call(name, kitContext())).rejects.toThrow();
            if (fx.writeCount) expect(fx.writeCount()).toBe(0);
            return;
          }
          const result = await call(name, kitContext());
          if (name === 'vote' || name === 'comment') {
            expect((result as { platformRef: string }).platformRef).toMatch(/\S/);
          }
          if (fx.writeCount) expect(fx.writeCount()).toBeGreaterThanOrEqual(1);
        });
      }
    });
  });
}
