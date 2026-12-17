import type { ChangeEvent } from '@prdash/contracts';
import { LIVE_KEY_PULL_REQUESTS, LIVE_KEY_SYNC_STATUS } from '@prdash/shared';

/**
 * What a change event means for the open UI, for the live channel: the end of a cycle changes the sync status; a change to a pull
 * request changes what the queue shows. Events of other sections say nothing here, so they add no key.
 */
export function liveKeysFor(event: ChangeEvent): string[] {
  if (event.kind === 'sync.cycle.completed' || event.kind === 'sync.cycle.partial') return [LIVE_KEY_SYNC_STATUS];
  if (event.kind.startsWith('pr.') || event.kind === 'comment.added' || event.kind === 'mention.received' || event.kind === 'thread.resolved' || event.kind === 'review.requested' || event.kind === 'reviewer.removed' || event.kind === 'vote.changed' || event.kind === 'check.changed' || event.kind === 'policy.changed') {
    return event.kind === 'pr.raised' ? [] : [LIVE_KEY_PULL_REQUESTS];
  }
  return [];
}
