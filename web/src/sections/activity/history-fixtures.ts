// A small fictional History for the unit tests and the stories of the screen. The service's own fixture (the dev
// server) is richer; this one is only what these tests need. Names are fictional.
import { ApiError, type ApiClient, type HistoryDetail, type HistoryEntry, type HistoryQuery, type HistoryResponse } from '@prdash/shared';

export const NOW = Date.UTC(2026, 11, 16, 12, 0, 0);
const DAY = 86_400_000;

const entry = (e: Omit<HistoryEntry, 'outcome'> & { outcome?: HistoryEntry['outcome'] }): HistoryEntry => ({
  outcome: e.finalState === 'merged' || e.finalState === 'completed' ? 'merged' : 'closed',
  ...e,
});

export const ENTRIES: HistoryEntry[] = [
  entry({
    prKey: 'gh:web#96', source: 'github', repo: 'contoso/web-app', number: 96, title: 'Add saved filters to the queue view', author: 'Sofia Alvarez', finalState: 'merged', closedAt: NOW - DAY,
    url: 'https://github.com/contoso/web-app/pull/96',
    interactions: [{ kind: 'commented', at: NOW - 2 * DAY, summary: 'Commented 2 times' }, { kind: 'approved', at: NOW - 2 * DAY, summary: 'Approved' }],
  }),
  entry({
    prKey: 'ado:data#214', source: 'ado', repo: 'contoso-ops/data-platform', number: 214, title: 'Bump the logging library', author: 'Luca Moretti', finalState: 'completed', closedAt: NOW - 4 * DAY,
    url: 'https://dev.azure.com/contoso/contoso-ops/_git/data-platform/pullrequest/214', interactions: [{ kind: 'viewed-file', at: NOW - 5 * DAY, summary: 'Viewed 3 files' }],
  }),
  entry({
    prKey: 'gh:web#88', source: 'github', repo: 'contoso/web-app', number: 88, title: 'Replace the hand-rolled date parser', author: 'Mina Okafor', finalState: 'closed', closedAt: NOW - 5 * DAY,
    url: 'https://github.com/contoso/web-app/pull/88', interactions: [{ kind: 'requested-changes', at: NOW - 6 * DAY, summary: 'Requested changes' }],
  }),
  entry({
    prKey: 'ado:data#207', source: 'ado', repo: 'contoso-ops/data-platform', number: 207, title: 'Cache the feature flag lookup', author: 'Avery Park', finalState: 'abandoned', closedAt: NOW - 8 * DAY,
    url: 'javascript:alert(1)', interactions: [{ kind: 'commented', at: NOW - 9 * DAY, summary: 'Commented' }],
  }),
];

export const DETAILS: Record<string, Omit<HistoryDetail, 'entry'>> = {
  'gh:web#96': {
    comments: [{ id: 'c1', at: NOW - 2 * DAY, path: 'src/queue/filters.ts', line: 42, body: 'Should an empty filter name be rejected?' }],
    votes: [{ at: NOW - 2 * DAY, vote: 'approved' }],
    ai: { state: 'findings' },
    findings: [{ id: 'f1', severity: 'medium', title: 'Filter names are not trimmed', detail: 'A name of only spaces is saved.', path: 'src/queue/filters.ts', line: 42 }],
  },
  'ado:data#214': { comments: [], votes: [], ai: { state: 'not-run' }, findings: [] },
  'gh:web#88': { comments: [], votes: [{ at: NOW - 6 * DAY, vote: 'requested-changes' }], ai: { state: 'none' }, findings: [] },
  'ado:data#207': { comments: [], votes: [], ai: { state: 'skipped', reason: 'Over the size limit' }, findings: [] },
};

/** What the service does with a query, for a fake ApiClient. */
export function answer(q: HistoryQuery = {}, entries: readonly HistoryEntry[] = ENTRIES): HistoryResponse {
  const words = (q.q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const matches = entries.filter(
    (e) =>
      (q.outcome === undefined || e.outcome === q.outcome) &&
      (q.source === undefined || e.source === q.source) &&
      (q.repo === undefined || e.repo === q.repo) &&
      (q.since === undefined || e.closedAt >= Number(q.since)) &&
      (q.until === undefined || e.closedAt < Number(q.until)) &&
      words.every((w) => e.title.toLowerCase().includes(w)),
  );
  return { entries: matches, total: matches.length, repos: [...new Set(entries.map((e) => e.repo))].sort(), all: entries.length };
}

export interface FakeOptions {
  entries?: readonly HistoryEntry[];
  failHistory?: boolean;
}

export function fakeHistoryApi(opts: FakeOptions = {}): ApiClient & { calls: HistoryQuery[] } {
  const entries = opts.entries ?? ENTRIES;
  const calls: HistoryQuery[] = [];
  let failed = opts.failHistory === true;
  return {
    calls,
    version: () => Promise.reject(new ApiError(500, 'internal', 'not used')),
    history: (q?: HistoryQuery) => {
      calls.push(q ?? {});
      if (failed) {
        failed = false;
        return Promise.reject(new ApiError(500, 'internal', 'The service had a problem.'));
      }
      return Promise.resolve(answer(q, entries));
    },
    historyEntry: ({ pr }: { pr: string }) => {
      const e = entries.find((x) => x.prKey === pr);
      const d = DETAILS[pr];
      return e === undefined || d === undefined ? Promise.reject(new ApiError(404, 'not-in-history', 'That pull request is not in History.')) : Promise.resolve({ entry: e, ...d });
    },
  } as unknown as ApiClient & { calls: HistoryQuery[] };
}
