// Fictional History for `dev:mock`, the e2e run and stories of the web: closed PRs on GitHub and Azure DevOps that
// the sample user took part in, written through the real Activity recorder and the closed-PR store so the read model
// is exercised end to end. Names are fictional (Contoso, Acme). Times are relative to `now`, so date filters work.

import type { Clock, Ids, Principal, Ulid } from '@prdash/contracts';
import { createMemoryActivityStore } from '../adapters/memory-store.js';
import { createActivity } from '../domain/activity.js';
import { createMemoryClosedPrStore } from './adapters/memory-closed-pr-store.js';
import type { ClosedPrRow, PrSnapshot } from './domain/closed-pr.js';
import { createHistory, type History, type LocalInteraction, type LocalInteractionSource } from './domain/history.js';

const DAY = 86_400_000;
const HOUR = 3_600_000;

export const DEV_PRINCIPAL: Principal = { id: 'dev-local-user' as Ulid, kind: 'local' };

interface Sample {
  platform: 'github' | 'ado';
  repo: string;
  number: number;
  title: string;
  author: string;
  finalState: ClosedPrRow['finalState'];
  closedDaysAgo: number;
  /** What the user did through the app, as Activity posts (`vote` carries its key). */
  posts?: { kind: string; key?: string; n?: number }[];
  runs?: number;
  viewed?: number;
  local?: LocalInteraction['kind'][];
  snapshot: PrSnapshot;
}

const none = { state: 'none' } as const;

const SAMPLES: readonly Sample[] = [
  {
    platform: 'github', repo: 'contoso/web-app', number: 96, title: 'Add saved filters to the queue view', author: 'Sofia Alvarez', finalState: 'merged', closedDaysAgo: 1,
    posts: [{ kind: 'comment', n: 2 }, { kind: 'vote', key: 'approve' }], runs: 1, viewed: 4,
    snapshot: {
      comments: [
        { id: 'c1', at: 0, path: 'src/queue/filters.ts', line: 42, body: 'Should an empty filter name be rejected here, or saved as "Untitled"?' },
        { id: 'c2', at: 0, body: 'Thanks for the quick fix. The saved-filter menu reads well now.' },
      ],
      votes: [{ at: 0, vote: 'approved' }],
      ai: { state: 'findings' },
      findings: [
        { id: 'f1', severity: 'medium', title: 'Filter names are not trimmed', detail: 'A name of only spaces is saved and shows as an empty menu entry.', path: 'src/queue/filters.ts', line: 42 },
        { id: 'f2', severity: 'low', title: 'Test covers only the happy path', detail: 'No test for a duplicate filter name.', path: 'src/queue/QueueView.test.tsx' },
      ],
    },
  },
  {
    platform: 'github', repo: 'contoso/billing-api', number: 57, title: 'Round invoice totals per line item', author: 'Tomas Berg', finalState: 'merged', closedDaysAgo: 3,
    posts: [{ kind: 'vote', key: 'approve' }], viewed: 2, snapshot: { comments: [], votes: [{ at: 0, vote: 'approved' }], ai: { state: 'not-run' }, findings: [] },
  },
  {
    platform: 'github', repo: 'contoso/web-app', number: 88, title: 'Replace the hand-rolled date parser', author: 'Mina Okafor', finalState: 'closed', closedDaysAgo: 5,
    posts: [{ kind: 'vote', key: 'request-changes' }, { kind: 'comment', n: 3 }], runs: 1,
    snapshot: {
      comments: [
        { id: 'c1', at: 0, path: 'src/dates/parse.ts', line: 18, body: 'This drops the time zone for inputs without an offset.' },
        { id: 'c2', at: 0, path: 'src/dates/parse.ts', line: 61, body: 'Please keep the old behaviour for two-digit years behind a flag.' },
        { id: 'c3', at: 0, body: 'Closing in favour of the library the platform team picked; happy to review that one.' },
      ],
      votes: [{ at: 0, vote: 'requested-changes' }],
      ai: { state: 'findings' },
      findings: [{ id: 'f1', severity: 'high', title: 'Local time is read as UTC', detail: 'Inputs without an offset are treated as UTC, which shifts dates by up to a day.', path: 'src/dates/parse.ts', line: 18 }],
    },
  },
  {
    platform: 'github', repo: 'contoso/jobs', number: 12, title: 'Add retry with backoff to the nightly export', author: 'Mina Okafor', finalState: 'merged', closedDaysAgo: 6,
    posts: [{ kind: 'comment' }], runs: 1, snapshot: { comments: [{ id: 'c1', at: 0, body: 'The cap of five attempts looks right for the nightly window.' }], votes: [], ai: none, findings: [] },
  },
  {
    platform: 'github', repo: 'contoso/billing-api', number: 51, title: 'Fix currency rounding in refunds', author: 'Tomas Berg', finalState: 'merged', closedDaysAgo: 9,
    posts: [{ kind: 'vote', key: 'approve' }], viewed: 1, snapshot: { comments: [], votes: [{ at: 0, vote: 'approved' }], ai: { state: 'skipped', reason: 'Over the 5,000 line limit' }, findings: [] },
  },
  {
    platform: 'github', repo: 'contoso/web-app', number: 80, title: 'WIP: keyboard shortcuts help dialog', author: 'Sofia Alvarez', finalState: 'closed', closedDaysAgo: 12,
    local: ['snoozed', 'pinned'], snapshot: { comments: [], votes: [], ai: { state: 'not-run' }, findings: [] },
  },
  {
    platform: 'ado', repo: 'contoso-ops/data-platform', number: 214, title: 'Bump the logging library to the next minor version', author: 'Luca Moretti', finalState: 'completed', closedDaysAgo: 4,
    posts: [{ kind: 'vote', key: 'approve' }], viewed: 3, snapshot: { comments: [], votes: [{ at: 0, vote: 'approved' }], ai: { state: 'not-run' }, findings: [] },
  },
  {
    platform: 'ado', repo: 'contoso-ops/data-platform', number: 207, title: 'Cache the feature flag lookup per request', author: 'Avery Park', finalState: 'abandoned', closedDaysAgo: 8,
    posts: [{ kind: 'comment', n: 2 }, { kind: 'vote', key: 'request-changes' }],
    snapshot: {
      comments: [
        { id: 'c1', at: 0, path: 'flags/cache.py', line: 27, body: 'The cache key ignores the tenant, so two tenants can share a value.' },
        { id: 'c2', at: 0, body: 'Abandoning is fine by me; the flag service already caches per request.' },
      ],
      votes: [{ at: 0, vote: 'requested-changes' }],
      ai: none,
      findings: [],
    },
  },
  {
    platform: 'ado', repo: 'contoso-ops/ops-portal', number: 330, title: 'Document the release checklist', author: 'Priya Nair', finalState: 'completed', closedDaysAgo: 20,
    posts: [{ kind: 'vote', key: 'approve' }], viewed: 2, snapshot: { comments: [], votes: [{ at: 0, vote: 'approved' }], ai: { state: 'not-run' }, findings: [] },
  },
  {
    platform: 'ado', repo: 'contoso-ops/ops-portal', number: 318, title: 'Rename widget factory and update call sites', author: 'Luca Moretti', finalState: 'abandoned', closedDaysAgo: 45,
    posts: [{ kind: 'comment' }, { kind: 'assign' }], snapshot: { comments: [{ id: 'c1', at: 0, body: 'The rename touches 60 call sites; can it be split by package?' }], votes: [], ai: { state: 'not-run' }, findings: [] },
  },
  // Past retention (180 days): kept in the store, never shown.
  {
    platform: 'github', repo: 'contoso/web-app', number: 12, title: 'Add a health check route', author: 'Avery Park', finalState: 'merged', closedDaysAgo: 220,
    posts: [{ kind: 'vote', key: 'approve' }], snapshot: { comments: [], votes: [], ai: { state: 'not-run' }, findings: [] },
  },
];

/** Closed PRs the user never touched through the app: in the store by mistake, they must not show (AC-F02-7.1). */
const UNTOUCHED: Sample = {
  platform: 'github', repo: 'contoso/web-app', number: 99, title: 'A PR the user never opened in the app', author: 'Sofia Alvarez', finalState: 'merged', closedDaysAgo: 2,
  snapshot: { comments: [], votes: [], ai: { state: 'not-run' }, findings: [] },
};

const prKeyOf = (s: Sample): string => (s.platform === 'github' ? `gh:github.com/${s.repo}#${s.number}` : `ado:dev.azure.com/contoso/${s.repo}!${s.number}`);
const urlOf = (s: Sample): string => {
  const [project, repo] = s.repo.split('/');
  return s.platform === 'github' ? `https://github.com/${s.repo}/pull/${s.number}` : `https://dev.azure.com/contoso/${project}/_git/${repo}/pullrequest/${s.number}`;
};

/** A History over fictional data, plus the principal it belongs to. */
export async function createDevHistory(now: number = Date.now()): Promise<{ history: History; principal: Principal }> {
  let t = now;
  const clock: Clock = { now: () => t, localDay: (at = t) => new Date(at).toISOString().slice(0, 10) };
  let n = 0;
  const ids: Ids = { ulid: () => `DEV${String(++n).padStart(6, '0')}` as Ulid };
  const store = createMemoryActivityStore();
  const activity = createActivity({ store, clock, ids });
  const closed = createMemoryClosedPrStore();
  const localRows = new Map<string, LocalInteraction[]>();

  for (const s of [...SAMPLES, UNTOUCHED]) {
    const prKey = prKeyOf(s);
    const closedAt = now - s.closedDaysAgo * DAY;
    // The user's work happened in the hours and days before the PR closed.
    let before = closedAt - 2 * HOUR;
    const step = (): number => (before -= HOUR);
    for (const p of s.posts ?? []) {
      for (let i = 0; i < (p.n ?? 1); i += 1) {
        t = step();
        await activity.recorder.record(DEV_PRINCIPAL, { kind: 'post', actionId: `act-${n}`, actionKind: p.kind, surface: 'review-header', ...(p.key === undefined ? {} : { key: p.key }), result: 'succeeded' }, prKey);
      }
    }
    for (let i = 0; i < (s.runs ?? 0); i += 1) {
      t = step();
      await activity.recordRun(DEV_PRINCIPAL, { runId: `run-${n}`, phase: 'finished', trigger: { manualActionId: `act-${n}` }, engine: 'mock', costMicros: 12_000 }, prKey);
    }
    const local: LocalInteraction[] = [
      ...Array.from({ length: s.viewed ?? 0 }, () => ({ kind: 'viewed-file' as const, at: step() })),
      ...(s.local ?? []).map((kind) => ({ kind, at: step() })),
    ];
    localRows.set(prKey, local);
    const snapshot: PrSnapshot = {
      ...s.snapshot,
      comments: s.snapshot.comments.map((c, i) => ({ ...c, at: closedAt - (3 + i) * HOUR })),
      votes: s.snapshot.votes.map((v) => ({ ...v, at: closedAt - 2 * HOUR })),
    };
    await closed.put({
      ownerId: DEV_PRINCIPAL.id,
      prKey,
      platform: s.platform,
      repo: s.repo,
      number: s.number,
      title: s.title,
      author: s.author,
      finalState: s.finalState,
      closedAt,
      url: urlOf(s),
      fetchedAt: closedAt + HOUR,
      snapshot,
    });
  }
  t = now;
  const local: LocalInteractionSource = { list: (_owner, prKey) => Promise.resolve(localRows.get(prKey) ?? []) };
  return { history: createHistory({ closed, activity: activity.query, local, clock }), principal: DEV_PRINCIPAL };
}
