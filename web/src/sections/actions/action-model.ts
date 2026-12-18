import { ACTIONS_ARRIVE_WITH, type QueueAuthor } from '@prdash/shared';

// The actions of a PR's column (F05 T010, FR-012, FR-013). In v0.1 each is shown and none can be used: the reason is one sentence for all of them.

export type ActionId = 'review' | 'approve' | 'request-changes' | 'merge' | 'snooze' | 'owner';

export interface ActionSpec {
  id: ActionId;
  label: string;
  /** The key that will do it, when it has one (listed, disabled, in the footer and the `?` sheet by the screen's key table). */
  key?: string;
  /** Why it cannot be used yet. */
  reason: string;
}

/** Whether the PR has an accountable human: a person's own PR does (its author); an agent PR does when someone directs the agent. */
export const hasAccountableHuman = (author: QueueAuthor): boolean => author.kind === 'human' || (author.kind === 'agent' && author.ownerUnknown !== true && author.directedBy !== undefined);

/** The column's actions, in order: Review, Approve, Request changes, Merge when ready, Snooze, and Reassign or Assign owner. */
export function actionsFor(author: QueueAuthor): ActionSpec[] {
  return [
    { id: 'review', label: 'Review', reason: ACTIONS_ARRIVE_WITH },
    { id: 'approve', label: 'Approve', key: 'a', reason: ACTIONS_ARRIVE_WITH },
    { id: 'request-changes', label: 'Request changes', key: 'r', reason: ACTIONS_ARRIVE_WITH },
    { id: 'merge', label: 'Merge when ready', reason: ACTIONS_ARRIVE_WITH },
    { id: 'snooze', label: 'Snooze', key: 's', reason: ACTIONS_ARRIVE_WITH },
    { id: 'owner', label: hasAccountableHuman(author) ? 'Reassign' : 'Assign owner', reason: ACTIONS_ARRIVE_WITH },
  ];
}
