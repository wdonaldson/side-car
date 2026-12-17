import type { ChangeEvent } from '@prdash/contracts';
import { LIVE_KEY_FOCUS } from '@prdash/shared';

/**
 * The events after which the Focus list or its count may have changed (data-model.md "Events"): a PR moved, a review was asked or
 * answered, a mention came, the criteria or settings changed, the user's directory or a credential changed. The list is derived on
 * read, so there is nothing to refresh: the live channel only tells open screens to read it again.
 */
const KINDS = [
  'pr.discovered', 'pr.opened', 'pr.pushed', 'pr.updated', 'pr.reopened', 'pr.merged', 'pr.closed', 'pr.moved', 'pr.raised',
  'comment.added', 'mention.received', 'thread.resolved', 'review.requested', 'reviewer.removed', 'vote.changed', 'check.changed', 'policy.changed',
  'run.completed', 'settings.changed', 'criteria.changed', 'credential.status.changed', 'sync.cycle.completed', 'sync.cycle.partial', 'directory.changed', 'clock.tick', 'snooze.woke',
] as const satisfies readonly ChangeEvent['kind'][];
export const FOCUS_EVENT_KINDS: ReadonlySet<string> = new Set(KINDS);

/** `LIVE_KEY_FOCUS` for an event Focus reads, and nothing for the rest. */
export const focusKeysFor = (event: Pick<ChangeEvent, 'kind'>): string[] => (FOCUS_EVENT_KINDS.has(event.kind) ? [LIVE_KEY_FOCUS] : []);
