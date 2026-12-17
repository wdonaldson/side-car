// The Full queue read model (F02 T002, US1 to US3). A read port hands over the open PRs of this reviewer, each already
// ranked (a score and its signals); this file selects a view, filters, orders, pages and counts. The scorer is another
// task: the port's adapter supplies the score and its factors. Nothing here writes.

import type { Principal } from '@prdash/contracts';
import { QUEUE_VIEW_IDS, type QueueItem, type QueueQuery, type QueueResponse, type QueueViewId, type QueueViewInfo } from '@prdash/shared';

/**
 * A PR in the queue with the views it belongs to (the adapter decides membership: criteria and teams are not this
 * file's) and any extra text a search should match, such as its cached comments (AC-F02-4.1). Neither reaches a client.
 */
export type QueueRecord = QueueItem & { views: readonly QueueViewId[]; searchText?: string };

/** What the queue reads from. The adapter in development and e2e is a fixture. */
export interface QueueReadPort {
  /** Every open PR that concerns this user, ranked or not: the read model orders them. */
  list(who: Principal): Promise<readonly QueueRecord[]>;
}

interface ViewDef {
  label: string;
  group: QueueViewInfo['group'];
  hint: string;
}

/** The views, as the walkthrough names them. The wording of the hints is the product's. */
export const VIEW_DEFS: Readonly<Record<QueueViewId, ViewDef>> = {
  mine: { label: 'Waiting on me', group: 'My queue', hint: 'PRs where you are a requested reviewer and it is your turn, ranked.' },
  raised: { label: 'Raised by auto-review', group: 'My queue', hint: 'PRs your auto-review rules flagged for you. Findings stay in the app until you post them.' },
  convo: { label: 'Replies waiting on me', group: 'My queue', hint: 'PRs with a thread where someone is waiting on your answer.' },
  team: { label: 'My teams', group: 'My queue', hint: 'Requests to any team you belong to.' },
  authored: { label: 'My PRs needing action', group: 'My queue', hint: 'Your PRs with threads, failing checks or conflicts.' },
  fast: { label: 'Low-risk fast path', group: 'My queue', hint: 'Docs, tests and dev-dependency PRs with green checks. A path rule plus a content check; AI findings never make a PR lower risk.' },
  stale: { label: 'Past p75 wait', group: 'Attention', hint: "Waiting longer than the team's p75 pickup time." },
  unowned: { label: 'Unowned agent PRs', group: 'Attention', hint: 'Agent PRs with no accountable human. Assign one, or they auto-close.' },
  big: { label: 'Over size budget', group: 'Attention', hint: 'More changed lines than the size budget. Ask for a split before review.' },
  ready: { label: 'Ready to merge', group: 'Attention', hint: 'Approvals and required checks complete.' },
  gh: { label: 'GitHub', group: 'Sources', hint: 'All open PRs from your GitHub organisations.' },
  ado: { label: 'Azure DevOps', group: 'Sources', hint: 'All open PRs from your Azure DevOps projects.' },
  agent: { label: 'Agent-authored', group: 'Sources', hint: 'PRs opened by coding agents.' },
  all: { label: 'All open', group: 'Sources', hint: 'Every open PR across both platforms.' },
};

export const DEFAULT_VIEW: QueueViewId = 'mine';
export const DEFAULT_PAGE = 100;
export const MAX_PAGE = 500;

/** Best first; ties by the longer wait, then the lower number (the epic's rule). */
export const byRank = (a: QueueItem, b: QueueItem): number => b.score - a.score || b.waitHours - a.waitHours || a.number - b.number || a.prKey.localeCompare(b.prKey);

const words = (q: string | undefined): string[] => (q ?? '').toLowerCase().split(/\s+/).filter(Boolean);

/** Whether every word is in the PR's title, repo, number, author, directing human, team, work item or extra search text. */
export function matchesText(item: QueueItem & { searchText?: string }, q: string | undefined): boolean {
  const want = words(q);
  if (want.length === 0) return true;
  const hay = [
    item.title,
    item.repo,
    String(item.number),
    `#${item.number}`,
    item.author.kind === 'human' ? item.author.name : `${item.author.agent} ${item.author.directedBy ?? ''}`,
    item.team ?? '',
    item.workItem ?? '',
    item.searchText ?? '',
  ]
    .join(' ')
    .toLowerCase();
  return want.every((w) => hay.includes(w));
}

/** The QueueItem a client sees: the record without its internal view list. */
export function toItem(record: QueueRecord): QueueItem {
  const { views, searchText, ...item } = record;
  void views;
  void searchText;
  return item;
}

export function selectQueue(records: readonly QueueRecord[], q: QueueQuery): QueueResponse {
  const view = q.view ?? DEFAULT_VIEW;
  const views: QueueViewInfo[] = QUEUE_VIEW_IDS.map((id) => ({ id, ...VIEW_DEFS[id], count: records.filter((r) => r.views.includes(id)).length }));
  // A search covers every open PR, not only the current view (decision 7); the filters still apply.
  const searching = words(q.q).length > 0;
  const matches = records
    .filter((r) => searching || r.views.includes(view))
    .filter((r) => q.source === undefined || r.source === q.source)
    .filter((r) => q.risk === undefined || r.risk === q.risk)
    .filter((r) => q.author === undefined || r.author.kind === q.author)
    .filter((r) => matchesText(r, q.q))
    .sort(byRank);
  const limit = Math.min(MAX_PAGE, Math.max(1, Number(q.limit ?? DEFAULT_PAGE)));
  const offset = Math.max(0, Number(q.offset ?? 0));
  return { view, items: matches.slice(offset, offset + limit).map(toItem), total: matches.length, views, all: records.length };
}

export interface Queue {
  select(who: Principal, q: QueueQuery): Promise<QueueResponse>;
}

export function createQueue(deps: { port: QueueReadPort }): Queue {
  return { select: async (who, q) => selectQueue(await deps.port.list(who), q) };
}
