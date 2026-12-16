// A minimal in-memory SourceConnector: proves the contract kit can pass, and is the template
// for the fuller fake platform (T030).

import type { ActionContext } from '../../src/actions.js';
import type { PrKey } from '../../src/storage.js';
import {
  SOURCE_CONNECTOR_CONTRACT_VERSION,
  type ConnectorCapabilities,
  type ConnectorWrites,
  type PrDetailDto,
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

  const detail: PrDetailDto = {
    prKey, platformId: 'pr-1', repo: file.repo, state: 'open', headSha: file.sha, updatedAt: 1_700_000_000_000,
    threads: [], votes: [], checks: [], policies: [], revisions: [], files: [], workItems: [],
  };

  const requireContext = (ctx: ActionContext | undefined, op: string): void => {
    if (ctx === undefined || ctx === null || ctx.__brand !== 'action-context' || !ctx.actionId) {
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
          changeSource: (s) => ({
            sourceId: s.sourceId,
            async *poll(signal) {
              if (signal.aborted) return;
              yield { sourceId: s.sourceId, eventKey: 'fake-event-1', kind: 'pr.discovered', prKey, backfill: true, payload: {} };
            },
          }),
          getPrDetail: () => authed(detail),
          getFileContent: () => authed(new TextEncoder().encode('# fake\n')),
          getOwnershipRules: () => authed(capabilities.ownershipSource === 'none' ? [] : [{ pattern: '*', owners: ['fake-user'] }]),
          getIdentity: () => authed({ platformUserId: 'user-1', login: 'fake-user', kind: 'person' as const }),
          async *listTeams() {
            yield { id: 'team-1', name: 'core' };
          },
          rateBudget: () => ({ remaining: 5000, resetAt: 1_700_000_900_000 }),
        },
      };
    },
  };

  return { connector, src, prKey, file, threadId: 'thread-1', writeCount: () => writes };
}
