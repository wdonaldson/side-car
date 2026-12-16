// Contract test kit for SourceConnector (ADR-0013). Run it against every connector: GitHub,
// Azure DevOps and the fake platform. It imports vitest, so only test files import it: it is
// not exported from the barrel and is reachable as `@prdash/contracts/kits/source-connector`.

import { Secret } from '@prdash/core';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ActionContext } from './actions.js';
import { collect, expectRegistersAtHostVersion, isAsyncIterable } from './kit-support.js';
import type { PrKey, Principal, Ulid } from './storage.js';
import {
  SOURCE_CONNECTOR_CONTRACT_VERSION,
  type ConnectorReads,
  type ConnectorWrites,
  type SourceConnector,
  type SourceRef,
  type TokenSource,
} from './source-connector.js';

/** What the kit needs from a connector instance, supplied by the factory. */
export interface ConnectorUnderTest {
  connector: SourceConnector;
  src: SourceRef;
  /** A PR the connector can read and write to. */
  prKey: PrKey;
  /** A file readable at that sha. */
  file: { repo: string; sha: string; path: string };
  /** A thread on that PR; without it the reply and resolve checks are skipped. */
  threadId?: string;
  /** A merge method the platform accepts; default `squash`. */
  mergeMethod?: string;
  /** Platform writes made so far. With it the kit proves a refused or read-only call wrote nothing. */
  writeCount?: () => number;
}

/** Called once per test: each test gets a fresh, unmodified platform. */
export type ConnectorFactory = () => ConnectorUnderTest | Promise<ConnectorUnderTest>;

const READS: Record<keyof ConnectorReads, true> = {
  discover: true, changeSource: true, getPrDetail: true, getFileContent: true,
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
const tokens: TokenSource = { getToken: () => Promise.resolve(new Secret(CANARY)) };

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
    beforeEach(async () => {
      fx = await factory();
      ({ reads, writes } = fx.connector.create(fx.src, tokens));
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

      it('returns PR detail for the PR asked for', async () => {
        const d = await reads.getPrDetail(fx.prKey);
        expect(d.prKey).toBe(fx.prKey);
        expect(d.headSha).toMatch(/\S/);
        expect(Number.isFinite(d.updatedAt)).toBe(true);
        for (const k of ['threads', 'votes', 'checks', 'policies', 'revisions', 'files', 'workItems'] as const) {
          expect(Array.isArray(d[k]), k).toBe(true);
        }
      });

      it('returns file content as bytes', async () => {
        const bytes = await reads.getFileContent(fx.file.repo, fx.file.sha, fx.file.path);
        expect(bytes).toBeInstanceOf(Uint8Array);
      });

      it('lists ownership rules, none when the platform has no ownership source', async () => {
        const rules = await reads.getOwnershipRules(fx.file.repo, fx.file.sha);
        expect(Array.isArray(rules)).toBe(true);
        if (fx.connector.capabilities.ownershipSource === 'none') expect(rules).toEqual([]);
      });

      it('lists teams as an async iterable', async () => {
        const it = reads.listTeams(fx.src.baseUrl);
        expect(isAsyncIterable(it)).toBe(true);
        await collect(it);
      });

      it('gives a change source that stops when aborted', async () => {
        const source = reads.changeSource(fx.src, []);
        expect(source.sourceId).toMatch(/\S/);
        const abort = new AbortController();
        abort.abort();
        const events = await collect(source.poll(abort.signal));
        for (const e of events) expect(e.kind).toMatch(/\S/);
      });

      it('never returns the token and never writes', async () => {
        const seen = [
          await collect(reads.discover(fx.src)),
          await reads.getIdentity(),
          await reads.getPrDetail(fx.prKey),
          await reads.getOwnershipRules(fx.file.repo, fx.file.sha),
          await collect(reads.listTeams(fx.src.baseUrl)),
          reads.rateBudget(),
        ];
        expect(JSON.stringify(seen)).not.toContain(CANARY);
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
          if (NEEDS_THREAD.has(name) && fx.threadId === undefined) t.skip();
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
