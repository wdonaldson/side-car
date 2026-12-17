// A fake platform as a SourceConnector: it reads the PRs in `fixtures.ts` and counts the writes it is asked for. It
// implements only the contract (`@prdash/contracts`), so adding it to a registry is the whole of its integration
// (AC-F00-2.2, ADR-0013). It lives in the test tree and is registered only by a test registration.

import {
  SOURCE_CONNECTOR_CONTRACT_VERSION,
  type ConnectorCapabilities,
  type PrKey,
  type PullRequestDetail,
  type SourceConnector,
} from '@prdash/contracts';
import type { ConnectorUnderTest } from '@prdash/contracts/kits/source-connector';
import { FAKE_PRS, FAKE_SOURCE, ME, scopeOf } from './fixtures.js';

export const FAKE_CONNECTOR_ID = 'fake';

/** The write port and its context, named through the contract so only `actions` and the contracts package name them (AC-F00-4.2). */
type Port = ReturnType<SourceConnector['create']>['writes'];
type Ctx = Parameters<Port['vote']>[0];

const CAPABILITIES: ConnectorCapabilities = {
  voteKinds: ['approve', 'request-changes', 'comment'],
  rerunChecks: 'actions-only',
  autoMerge: true,
  iterations: false,
  ownershipSource: 'codeowners',
};

const connectorError = (code: 'rate-limited' | 'not-found', message: string): Error =>
  Object.assign(new Error(message), { code, ...(code === 'rate-limited' ? { retryAt: 1_700_000_900_000 } : {}) });

/** The fake platform. Each call is a fresh platform with all its PRs unchanged and its rate budget full. */
export function createFakePlatform(prs: readonly { detail: PullRequestDetail; reasons: readonly string[] }[] = FAKE_PRS): ConnectorUnderTest {
  const byKey = new Map(prs.map((p) => [p.detail.prKey, p]));
  const first = prs[0]?.detail;
  if (first === undefined) throw new Error('a fake platform needs at least one pull request');
  let writes = 0;
  let refs = 0;
  let exhausted = false;

  const write = async <T>(ctx: Ctx, op: string, fn: () => T): Promise<T> => {
    if (ctx === undefined || ctx === null || ctx.__brand === undefined || !ctx.actionId) throw new Error(`${op}: a write needs the context an action carries`);
    const result = fn();
    writes += 1;
    return result;
  };
  const ref = () => ({ platformRef: `fake-ref-${++refs}` });

  const connector: SourceConnector = {
    id: FAKE_CONNECTOR_ID,
    contract: 'source-connector',
    contractVersion: SOURCE_CONNECTOR_CONTRACT_VERSION,
    platform: 'fake',
    capabilities: CAPABILITIES,
    create: (_src, tokens) => {
      const authed = async <T>(value: T): Promise<T> => {
        await tokens.getToken();
        return value;
      };
      const w: Port = {
        vote: (ctx, _pr, vote) => write(ctx, 'vote', () => {
          if (!CAPABILITIES.voteKinds.includes(vote)) throw new Error(`vote "${vote}" is not supported`);
          return ref();
        }),
        comment: (ctx) => write(ctx, 'comment', ref),
        reply: (ctx) => write(ctx, 'reply', ref),
        setThreadState: (ctx) => write(ctx, 'setThreadState', () => undefined),
        merge: (ctx) => write(ctx, 'merge', () => undefined),
        setAutoMerge: (ctx) => write(ctx, 'setAutoMerge', () => undefined),
        setReviewers: (ctx) => write(ctx, 'setReviewers', () => undefined),
        setAssignee: (ctx) => write(ctx, 'setAssignee', () => undefined),
        setLabels: (ctx) => write(ctx, 'setLabels', () => undefined),
        close: (ctx) => write(ctx, 'close', () => undefined),
        rerunChecks: (ctx) => write(ctx, 'rerunChecks', () => undefined),
      };
      return {
        writes: w,
        reads: {
          async *discover() {
            await authed(null);
            yield { level: 'org', platformId: 'org-1', naturalKey: `fake:${FAKE_SOURCE.baseUrl.replace('https://', '')}/acme`, name: 'acme' };
            const repos = [...new Set(prs.map((p) => p.detail.repo))];
            for (const repo of repos) yield { level: 'repo', platformId: `repo-${repo}`, naturalKey: scopeOf(repo), name: repo.split('/')[1] ?? repo, parent: 'org-1' };
          },
          changeSource: (s, scopes, since) => ({
            sourceId: s.sourceId,
            async *poll(signal) {
              for (const p of prs) {
                if (signal.aborted) return;
                if (!scopes.includes(scopeOf(p.detail.repo)) || (since !== undefined && p.detail.updatedAt < since)) continue;
                yield { sourceId: s.sourceId, eventKey: `upd:${p.detail.prKey}:${p.detail.updatedAt}`, kind: 'pr.updated', prKey: p.detail.prKey, backfill: false, payload: {} };
              }
            },
          }),
          async *involvement(_s, scopes, signal) {
            await authed(null);
            for (const p of prs) {
              if (signal.aborted) return;
              if (!scopes.includes(scopeOf(p.detail.repo))) continue;
              yield { prKey: p.detail.prKey, reasons: p.reasons as never, updatedAt: p.detail.updatedAt };
            }
          },
          getPrDetail: (key: PrKey) => {
            if (exhausted) return Promise.reject(connectorError('rate-limited', 'rate limited, try again later'));
            const found = byKey.get(key);
            return found === undefined ? Promise.reject(connectorError('not-found', 'no such pull request')) : authed(found.detail);
          },
          getFileContent: () => authed(new TextEncoder().encode('# fake\n')),
          getOwnershipRules: () => authed([{ pattern: '*', owners: ['fake-user'], source: 'codeowners' as const, order: 0, required: false }]),
          getIdentity: () => authed({ ...ME, email: 'fake-user@example.test', emailVerified: true, displayName: 'Fake User', groupsReadable: true }),
          async *listTeams() {
            yield { platformId: 'team-1', name: 'core', kind: 'team' as const, memberLogins: ['fake-user'] };
          },
          rateBudget: () => ({ remaining: exhausted ? 0 : 5000, resetAt: 1_700_000_900_000, limit: 5000 }),
        },
      };
    },
  };

  return {
    connector,
    src: FAKE_SOURCE,
    prKey: first.prKey,
    scope: scopeOf(first.repo),
    missingPrKey: `fake:fake.example.test/acme/api#404` as PrKey,
    exhaustBudget: () => { exhausted = true; },
    file: { repo: first.repo, sha: first.headSha, path: 'src/index.ts' },
    writeCount: () => writes,
  };
}
