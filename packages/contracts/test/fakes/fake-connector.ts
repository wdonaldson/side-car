// A minimal in-memory SourceConnector: proves the contract kit can pass, and is the template
// for the fuller fake platform (T030).

import type { ActionContext } from '../../src/actions.js';
import type { PrKey } from '../../src/storage.js';
import {
  SOURCE_CONNECTOR_CONTRACT_VERSION,
  type ConnectorCapabilities,
  type ConnectorWrites,
  type PullRequestDetail,
  type SourceConnector,
  type SourceRef,
} from '../../src/source-connector.js';
import type { ConnectorUnderTest } from '../../src/source-connector.kit.js';

const FULL: ConnectorCapabilities = {
  voteKinds: ['approve', 'request-changes', 'comment'],
  rerunChecks: 'actions-only',
  autoMerge: true,
  iterations: false,
  ownershipSource: 'codeowners',
};

export function createFakeConnector(overrides: Partial<ConnectorCapabilities> = {}): ConnectorUnderTest {
  const capabilities: ConnectorCapabilities = { ...FULL, ...overrides };
  const src: SourceRef = { sourceId: 'fake-1', baseUrl: 'https://fake.example.test' };
  const prKey = 'fake:fake.example.test/acme/api#1' as PrKey;
  const file = { repo: 'acme/api', sha: 'a'.repeat(40), path: 'README.md' };
  let writes = 0;
  let refs = 0;

  const scope = 'fake:fake.example.test/acme/api';
  const missingPrKey = 'fake:fake.example.test/acme/api#404' as PrKey;
  let exhausted = false;
  const me = { platformUserId: 'user-1', login: 'fake-user', kind: 'person' as const };
  const detail: PullRequestDetail = {
    prKey, platformId: 'pr-1', repo: file.repo, number: 1, state: 'open', draft: false, title: 'Fake change', body: 'A fake change.',
    author: me, baseRef: 'main', headRef: 'feature/fake', headSha: file.sha, createdAt: 1_699_999_000_000, updatedAt: 1_700_000_000_000, labels: [],
    reviewers: [{ reviewerRef: 'user-1', kind: 'account', login: 'fake-user', required: false }],
    threads: [{ platformId: 'thread-1', kind: 'review', path: 'README.md', line: 1, side: 'head', resolved: false, outdated: false,
      comments: [{ platformId: 'comment-1', author: me, body: 'A fake comment.', createdAt: 1_699_999_500_000 }] }],
    votes: [], checks: [{ name: 'build', state: 'success', required: true, revisionId: file.sha }], policies: [],
    revisions: [{ revisionId: file.sha, kind: 'head-sha', sha: file.sha, pushedAt: 1_699_999_100_000, forcePush: false }],
    files: [{ path: 'README.md', status: 'modified', additions: 1, deletions: 0, revisionId: file.sha }], workItems: [],
  };
  const connectorError = (code: 'rate-limited' | 'not-found', message: string): Error =>
    Object.assign(new Error(message), { code, ...(code === 'rate-limited' ? { retryAt: 1_700_000_900_000 } : {}) });

  const requireContext = (ctx: ActionContext | undefined, op: string): void => {
    if (ctx === undefined || ctx === null || ctx.__brand === undefined || !ctx.actionId) {
      throw new Error(`${op}: a write needs an ActionContext`);
    }
  };
  /** Runs one write behind the context check and counts it. */
  const write = async <T>(ctx: ActionContext, op: string, fn: () => T): Promise<T> => {
    requireContext(ctx, op);
    const result = fn();
    writes += 1;
    return result;
  };
  const ref = () => ({ platformRef: `fake-ref-${++refs}` });

  const connector: SourceConnector = {
    id: 'fake',
    contract: 'source-connector',
    contractVersion: SOURCE_CONNECTOR_CONTRACT_VERSION,
    platform: 'fake',
    capabilities,
    create: (_src, tokens) => {
      const authed = async <T>(value: T): Promise<T> => {
        await tokens.getToken(); // a real connector would put reveal() in a header here
        return value;
      };
      const w: ConnectorWrites = {
        vote: (ctx, _pr, vote) => write(ctx, 'vote', () => {
          if (!capabilities.voteKinds.includes(vote)) throw new Error(`vote "${vote}" is not supported`);
          return ref();
        }),
        comment: (ctx) => write(ctx, 'comment', ref),
        reply: (ctx) => write(ctx, 'reply', ref),
        setThreadState: (ctx) => write(ctx, 'setThreadState', () => undefined),
        merge: (ctx) => write(ctx, 'merge', () => undefined),
        setAutoMerge: (ctx) => write(ctx, 'setAutoMerge', () => {
          if (!capabilities.autoMerge) throw new Error('auto-merge is not supported');
        }),
        setReviewers: (ctx) => write(ctx, 'setReviewers', () => undefined),
        setAssignee: (ctx) => write(ctx, 'setAssignee', () => undefined),
        setLabels: (ctx) => write(ctx, 'setLabels', () => undefined),
        close: (ctx) => write(ctx, 'close', () => undefined),
        rerunChecks: (ctx) => write(ctx, 'rerunChecks', () => {
          if (capabilities.rerunChecks === 'none') throw new Error('re-running checks is not supported');
        }),
      };
      return {
        writes: w,
        reads: {
          async *discover() {
            await authed(null);
            yield { level: 'org', platformId: 'org-1', naturalKey: 'fake:fake.example.test/acme', name: 'acme' };
            yield { level: 'repo', platformId: 'repo-1', naturalKey: 'fake:fake.example.test/acme/api', name: 'api', parent: 'org-1' };
          },
          changeSource: (s, scopes, since) => ({
            sourceId: s.sourceId,
            async *poll(signal) {
              if (signal.aborted || !scopes.includes(scope) || (since !== undefined && detail.updatedAt < since)) return;
              yield { sourceId: s.sourceId, eventKey: `upd:${prKey}:${detail.updatedAt}`, kind: 'pr.updated', prKey, backfill: false, payload: {} };
            },
          }),
          async *involvement(_s, scopes, signal) {
            if (signal.aborted || !scopes.includes(scope)) return;
            await authed(null);
            yield { prKey, reasons: ['review-requested'], updatedAt: detail.updatedAt };
          },
          getPrDetail: (key) => {
            if (exhausted) return Promise.reject(connectorError('rate-limited', 'rate limited, try again later'));
            if (key !== prKey) return Promise.reject(connectorError('not-found', 'no such pull request'));
            return authed(detail);
          },
          getFileContent: () => authed(new TextEncoder().encode('# fake\n')),
          getOwnershipRules: () => authed(capabilities.ownershipSource === 'none' ? [] : [{ pattern: '*', owners: ['fake-user'], source: capabilities.ownershipSource, order: 0, required: false }]),
          getIdentity: () => authed({ ...me, email: 'fake-user@example.test', emailVerified: true, displayName: 'Fake User', groupsReadable: true }),
          async *listTeams() {
            yield { platformId: 'team-1', name: 'core', kind: 'team' as const, memberLogins: ['fake-user'] };
          },
          rateBudget: () => ({ remaining: exhausted ? 0 : 5000, resetAt: 1_700_000_900_000, limit: 5000 }),
        },
      };
    },
  };

  return { connector, src, prKey, scope, missingPrKey, exhaustBudget: () => { exhausted = true; }, file, threadId: 'thread-1', writeCount: () => writes };
}
