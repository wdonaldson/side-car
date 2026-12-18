// The Full queue read model (F02 T002, US1 to US3). A read port hands over the open PRs of this reviewer, each already
// ranked (a score and its signals); this file selects a view, filters, orders, pages and counts. The scorer is another
// task: the port's adapter supplies the score and its factors. Nothing here writes.

import type { Principal } from '@prdash/contracts';
import type { QueueItem, QueueQuery, QueueResponse, QueueViewId, QueueViewInfo } from '@prdash/shared';
import { rescore } from './score.js';
import { UnknownViewError, type RecordFile, type ReviewFacts, type ViewSet } from './views.js';
import type { RankingSettings } from './weights.js';

/**
 * A PR in the queue with what this reviewer's relation to it is (the adapter supplies it: requests, teams and responses
 * are not this file's; the views in `views.ts` read it) and any extra text a search should match, such as its cached
 * comments (AC-F02-4.1). Neither reaches a client.
 */
export type QueueRecord = QueueItem & {
  facts: ReviewFacts;
  /** The changed files with their kinds, where known: the file rules (the fast path) read them. Never reaches a client. */
  files?: readonly RecordFile[];
  searchText?: string;
  /** I am a required reviewer or code owner of it: a scorer input that is not a column of the row (AC-F02-2.2 re-scores with it). */
  requiredReviewer?: boolean;
};

/** What the queue reads from. The adapter in development and e2e is a fixture. */
export interface QueueReadPort {
  /** Every open PR that concerns this user, ranked or not: the read model orders them. */
  list(who: Principal): Promise<readonly QueueRecord[]>;
}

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
  const { facts, files, searchText, requiredReviewer, ...item } = record;
  void facts;
  void files;
  void searchText;
  void requiredReviewer;
  return item;
}

/**
 * Drafts are left out first, before any view, count, search or page is made (AC-F02-1.5): a draft is between its author and
 * their CI, so it asks nothing of the team yet. `hiddenDrafts` says how many, so the queue can say so in one line.
 * Every view is a `view` criterion the engine decides (F17 T015): the rows of a view and the count beside it are the same verdicts,
 * and a PR a view could not judge is left out of both, with its hint saying how many and why (F02 plan D5a).
 */
export function selectQueue(all: readonly QueueRecord[], q: QueueQuery, opts: { showDrafts?: boolean; views: ViewSet }): QueueResponse {
  const records = opts.showDrafts === true ? all : all.filter((r) => r.draft !== true);
  const hiddenDrafts = all.length - records.length;
  const set = opts.views;
  const view = q.view ?? (set.views.some((v) => v.id === DEFAULT_VIEW) ? DEFAULT_VIEW : (set.views[0]?.id ?? DEFAULT_VIEW));
  if (!set.views.some((v) => v.id === view)) throw new UnknownViewError(view);
  const verdicts = new Map(records.map((r) => [r, set.verdicts(r)]));
  const judged: { criterionId: string; version: number; matched: boolean }[] = [];
  const views: QueueViewInfo[] = set.views.map((v) => {
    const held = records.filter((r) => verdicts.get(r)?.get(v.id) === true).length;
    const unjudged = records.filter((r) => verdicts.get(r)?.get(v.id) === 'unknown').length;
    const left = v.why === undefined ? 0 : unjudged;
    const hint = left === 0 ? v.hint : `${v.hint} ${left} open ${left === 1 ? 'PR is' : 'PRs are'} not judged: ${v.why}.`;
    if (held > 0 || (unjudged === 0 && records.length > 0)) judged.push({ criterionId: v.criterionId, version: v.version, matched: held > 0 });
    return { id: v.id, label: v.label, group: v.group, hint, count: held, criterionId: v.criterionId, version: v.version };
  });
  set.observe?.(judged);
  // A search covers every open PR, not only the current view (decision 7); the filters still apply.
  const searching = words(q.q).length > 0;
  const matches = records
    .filter((r) => searching || verdicts.get(r)?.get(view) === true)
    .filter((r) => q.source === undefined || r.source === q.source)
    .filter((r) => q.risk === undefined || r.risk === q.risk)
    .filter((r) => q.author === undefined || r.author.kind === q.author)
    .filter((r) => matchesText(r, q.q))
    .sort(byRank);
  const limit = Math.min(MAX_PAGE, Math.max(1, Number(q.limit ?? DEFAULT_PAGE)));
  const offset = Math.max(0, Number(q.offset ?? 0));
  return { view, items: matches.slice(offset, offset + limit).map(toItem), total: matches.length, views, all: records.length, hiddenDrafts };
}

export interface Queue {
  select(who: Principal, q: QueueQuery): Promise<QueueResponse>;
}

/**
 * With `settings`, every read scores the PRs with the weights and the default p75 in force (AC-F02-2.2): changing one in
 * Settings re-ranks the next read and its breakdown says what it now is, with no rebuild (the score has no table, plan D2).
 * A PR whose team has no p75 is held to the default as it stands now (AC-F02-2.4). Without it the port's own scores stand
 * (the dev fixture), where `showDrafts` alone says whether drafts are listed.
 */
export function createQueue(deps: {
  port: QueueReadPort;
  settings?: (who: Principal) => Promise<RankingSettings>;
  showDrafts?: (who: Principal) => Promise<boolean>;
  /** The views for a reader. It is handed the records the queue just read, so a view can follow a repository's own criteria. */
  views: (who: Principal, records: readonly QueueRecord[]) => Promise<ViewSet>;
}): Queue {
  return {
    select: async (who, q) => {
      const records = await deps.port.list(who);
      const views = await deps.views(who, records);
      if (deps.settings === undefined) return selectQueue(records, q, { showDrafts: deps.showDrafts === undefined ? false : await deps.showDrafts(who), views });
      const { weights, defaultP75Hours, showDrafts } = await deps.settings(who);
      const scored = records.map<QueueRecord>((r) => {
        const held = r.p75From === 'default' ? { ...r, p75Hours: defaultP75Hours } : r;
        const { score, factors } = rescore(toItem(held), { requiredReviewer: r.requiredReviewer ?? false }, weights);
        return { ...held, score, factors };
      });
      return selectQueue(scored, q, { showDrafts, views });
    },
  };
}
