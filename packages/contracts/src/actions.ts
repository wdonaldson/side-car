// The click-only write path. Section: actions. See ADR-0012 and ADR-0004.
// Only `actions` may import ConnectorWrites (dependency-cruiser rule).

import type { PrKey, Principal, Ulid } from './storage.js';

export const ACTIONS_CONTRACT_VERSION = '1.0.0';

export type ActionKind =
  | 'vote' | 'comment' | 'reply' | 'resolve' | 'reopen' | 'merge' | 'auto-merge'
  | 'reviewers' | 'assign' | 'label' | 'close' | 'rerun-checks' | 'nudge' | 'post-finding';

/**
 * Proof that a person asked for this exact write. Minted by the UI for one click or key press,
 * sent with the API call, verified and stored by `actions`, used once.
 * There is no constructor outside `actions`: background code cannot obtain one.
 */
export interface ActionContext {
  readonly actionId: Ulid;
  readonly principal: Principal;
  readonly surface: string;          // 'focus-card', 'review-header', 'bulk-panel', ...
  readonly key?: string;             // keyboard shortcut used, if any
  readonly confirmedAt?: number;     // required for votes, merges, reviewer changes
  readonly confirmationText?: string;// what the user was shown: what happens, who sees it, can it be undone
  readonly headSha?: string;         // the head the user saw; a moved head refuses the write
  readonly __brand: 'action-context';
}

export type ActionOutcome =
  | { kind: 'succeeded'; platformRef: string; url?: string }
  | { kind: 'refused'; reason: string }        // approval policy, bulk cap, eligibility, stale head
  | { kind: 'failed'; error: string; retryable: boolean };

export interface ActionRequest { kind: ActionKind; prKey: PrKey; params: Record<string, unknown> }

/** The only service that posts. Validates, posts through the connector, records Activity from the response. */
export interface ActionService {
  perform(ctx: ActionContext, req: ActionRequest): Promise<ActionOutcome>;
  /** At most 5 approvals per batch, enforced here, not in settings. */
  performBatch(ctx: ActionContext, reqs: readonly ActionRequest[]): Promise<ActionOutcome[]>;
}
