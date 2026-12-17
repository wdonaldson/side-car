import type { CachedPullRequest, InvolvementReason, InvolvementStore, PrKey, PrListItem, PrListQuery, PullRequestDetail, PullRequestStore, TxHandles, UnitOfWork } from '@prdash/contracts';
import { parsePullRequestDetail } from '../../connectors/index.js';
import { REPOSITORIES, type Sync } from '../../storage/index.js';
import { keepEarlierRevisions, scopeKeyOf } from '../domain/pr-cache.js';

export class PrCacheError extends Error {
  constructor(readonly code: 'wrong-source', message: string) {
    super(message);
    this.name = 'PrCacheError';
  }
}

export interface PrCacheDeps {
  unitOfWork: UnitOfWork;
  /** Reads. Every write goes through the unit of work. */
  stores: { pullRequests: PullRequestStore; involvement: InvolvementStore };
  now: () => number;
}

export interface IngestInput {
  detail: PullRequestDetail;
  sourceId: string;
  /** The repo scope node's key. Defaults to what the PR key says. */
  scopeKey?: string;
  /** When the platform was read. Defaults to now. */
  fetchedAt?: number;
}

export interface IngestOptions {
  /** The key the cache knew the PR by (from the change hint), when the platform now answers under another one: a rename or transfer. */
  knownAs?: PrKey;
  /**
   * Runs inside the transaction, after the PR is written and before it commits, with what was cached before. A cycle derives and
   * appends its change events here, so the PR and its events land together or not at all. Throwing rolls everything back.
   */
  inTransaction?: (ctx: { previous: CachedPullRequest | undefined; created: boolean; tx: TxHandles }) => void;
}

export interface IngestResult {
  prKey: PrKey;
  created: boolean;
  /** The key it had before, when it moved. */
  movedFrom?: PrKey;
}

/** Why the user is involved in a PR, as one search saw it. */
export interface InvolvementEntry {
  prKey: PrKey;
  reasons: readonly InvolvementReason[];
}

export interface PrCache {
  /** Validates, then writes one PR with its children (and, if given, why the account is involved) in one transaction. */
  ingest(pr: IngestInput, why?: { accountId: string; reasons: readonly InvolvementReason[] }, options?: IngestOptions): Promise<IngestResult>;
  /** Records the hits of one or more searches as a union per PR. A PR that is not cached is reported, not an error: the cycle fetches it next. */
  recordInvolvement(accountId: string, hits: readonly InvolvementEntry[]): Promise<{ recorded: number; uncached: PrKey[] }>;
  /** By its key or any key it had. */
  get(prKey: PrKey): Promise<CachedPullRequest | undefined>;
  /** `visible` is the exclusion filter: it hides rows, it deletes none. */
  list(query?: PrListQuery): Promise<PrListItem[]>;
}

/**
 * The PR cache of the sync section (plan D3 step 5, D4, D5). The storage layer already writes a PR whole, keeps a renamed PR's
 * row and its old key, and holds involvement as one row per (PR, account, reason); this is the layer a cycle calls. It checks
 * what a connector hands over, keeps the revisions a force push would drop, and joins the PR, its involvement and the caller's
 * own writes in one transaction.
 */
export function createPrCache(deps: PrCacheDeps): PrCache {
  const { unitOfWork, stores, now } = deps;
  const prsOf = (tx: TxHandles): Sync<PullRequestStore> => tx.repo<Sync<PullRequestStore>>(REPOSITORIES.pullRequests);
  const involvementOf = (tx: TxHandles): Sync<InvolvementStore> => tx.repo<Sync<InvolvementStore>>(REPOSITORIES.involvement);

  return {
    async ingest(pr, why, options = {}) {
      const detail = parsePullRequestDetail(pr.detail);
      if (!detail.prKey.startsWith(`${pr.sourceId}/`)) throw new PrCacheError('wrong-source', `Pull request ${detail.prKey} does not belong to source ${pr.sourceId}.`);
      const scopeKey = pr.scopeKey ?? scopeKeyOf(detail.prKey);
      const fetchedAt = pr.fetchedAt ?? now();
      return unitOfWork.run((tx) => {
        const prs = prsOf(tx);
        const previous = prs.get(options.knownAs ?? detail.prKey);
        const { created } = prs.upsert({ detail: keepEarlierRevisions(previous?.detail, detail), sourceId: pr.sourceId, scopeKey, fetchedAt });
        if (why !== undefined) involvementOf(tx).touch(detail.prKey, why.accountId, why.reasons, now());
        options.inTransaction?.({ previous, created, tx });
        const movedFrom = previous !== undefined && previous.detail.prKey !== detail.prKey ? previous.detail.prKey : undefined;
        return { prKey: detail.prKey, created, ...(movedFrom === undefined ? {} : { movedFrom }) };
      });
    },

    recordInvolvement(accountId, hits) {
      const merged = new Map<PrKey, Set<InvolvementReason>>();
      for (const hit of hits) {
        const reasons = merged.get(hit.prKey) ?? new Set<InvolvementReason>();
        for (const r of hit.reasons) reasons.add(r);
        merged.set(hit.prKey, reasons);
      }
      const at = now();
      return unitOfWork.run((tx) => {
        const prs = prsOf(tx);
        const involvement = involvementOf(tx);
        const uncached: PrKey[] = [];
        let recorded = 0;
        for (const [prKey, reasons] of merged) {
          if (prs.resolve(prKey) === undefined) {
            uncached.push(prKey);
            continue;
          }
          involvement.touch(prKey, accountId, [...reasons], at);
          recorded++;
        }
        return { recorded, uncached };
      });
    },

    get: (prKey) => stores.pullRequests.get(prKey),
    list: (query) => stores.pullRequests.list(query),
  };
}
