/**
 * Pull requests shaped like the mock GitHub server's default scenario (`mocks/scenarios/default.json`), for stories.
 * The web may not import the mocks (dependency rule), so the values are copied; `mock-prs.test.ts` fails when a copy
 * drifts from the scenario file, so a story always shows data the mock server really serves.
 */
export interface MockFile {
  filename: string;
  additions: number;
  deletions: number;
}

export interface MockPr {
  repo: string; // org/name
  number: number;
  title: string;
  author: string; // login
  createdAt: string;
  labels: readonly string[];
  requestedReviewers: readonly string[];
  requestedTeams: readonly string[];
  draft: boolean;
  merged: boolean;
  files: readonly MockFile[];
}

/** The scenario's clock, and the user the stories act as (a token in the scenario). */
export const MOCK_NOW = '2026-03-02T10:00:00Z';
export const MOCK_ME = 'priya-raman';

export const MOCK_USERS: Readonly<Record<string, string>> = {
  'priya-raman': 'Priya Raman',
  'tomas-berg': 'Tomas Berg',
  'mina-okafor': 'Mina Okafor',
  'sofia-alvarez': 'Sofia Alvarez',
  'autofix-agent[bot]': 'Autofix Agent',
};

export const MOCK_PRS: readonly MockPr[] = [
  {
    repo: 'contoso/web-app',
    number: 101,
    title: 'Add saved filters to the queue view',
    author: 'sofia-alvarez',
    createdAt: '2026-02-24T09:12:00Z',
    labels: ['feature'],
    requestedReviewers: ['priya-raman'],
    requestedTeams: ['web'],
    draft: false,
    merged: false,
    files: [
      { filename: 'src/queue/filters.ts', additions: 64, deletions: 0 },
      { filename: 'src/queue/QueueView.tsx', additions: 31, deletions: 8 },
      { filename: 'src/queue/QueueView.test.tsx', additions: 22, deletions: 0 },
      { filename: 'src/billing/invoice-link.ts', additions: 3, deletions: 1 },
    ],
  },
  {
    repo: 'contoso/web-app',
    number: 102,
    title: 'WIP: keyboard shortcuts help dialog',
    author: 'sofia-alvarez',
    createdAt: '2026-03-01T13:00:00Z',
    labels: [],
    requestedReviewers: [],
    requestedTeams: [],
    draft: true,
    merged: false,
    files: [
      { filename: 'src/help/ShortcutsDialog.tsx', additions: 48, deletions: 0 },
      { filename: 'src/help/shortcuts.ts', additions: 20, deletions: 0 },
    ],
  },
  {
    repo: 'contoso/web-app',
    number: 103,
    title: 'Bump tooling dependencies',
    author: 'autofix-agent[bot]',
    createdAt: '2026-03-02T06:00:00Z',
    labels: ['dependencies', 'agent-authored'],
    requestedReviewers: [],
    requestedTeams: ['platform'],
    draft: false,
    merged: false,
    files: [
      { filename: 'package.json', additions: 4, deletions: 4 },
      { filename: 'package-lock.json', additions: 210, deletions: 188 },
      { filename: 'scripts/postinstall.js', additions: 18, deletions: 0 },
    ],
  },
  {
    repo: 'contoso/billing-api',
    number: 57,
    title: 'Round invoice totals per line item',
    author: 'tomas-berg',
    createdAt: '2026-02-20T10:00:00Z',
    labels: ['bug'],
    requestedReviewers: [],
    requestedTeams: ['billing'],
    draft: false,
    merged: false,
    files: [
      { filename: 'src/Billing/InvoiceCalculator.cs', additions: 27, deletions: 9 },
      { filename: 'tests/Billing.Tests/InvoiceCalculatorTests.cs', additions: 40, deletions: 2 },
    ],
  },
  {
    repo: 'contoso/billing-api',
    number: 58,
    title: 'Fix currency rounding in refunds',
    author: 'tomas-berg',
    createdAt: '2026-02-10T10:00:00Z',
    labels: [],
    requestedReviewers: [],
    requestedTeams: [],
    draft: false,
    merged: true,
    files: [{ filename: 'src/Billing/RefundService.cs', additions: 6, deletions: 3 }],
  },
  {
    repo: 'contoso/jobs',
    number: 12,
    title: 'Add retry with backoff to the nightly export',
    author: 'mina-okafor',
    createdAt: '2026-02-27T08:00:00Z',
    labels: [],
    requestedReviewers: [],
    requestedTeams: ['data'],
    draft: false,
    merged: false,
    files: [
      { filename: 'jobs/export_nightly.py', additions: 34, deletions: 6 },
      { filename: 'jobs/retry.py', additions: 29, deletions: 0 },
    ],
  },
];

/** "2h", "3d": how long ago, relative to the scenario clock. */
export function ageLabel(createdAt: string, now: string = MOCK_NOW): string {
  const hours = Math.max(0, Math.round((Date.parse(now) - Date.parse(createdAt)) / 3_600_000));
  return hours < 24 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}

export type MockState = 'Merged' | 'Draft' | 'Needs your review' | 'Needs review';

/** The one word a card shows: merged, draft, asked of you, or just open. */
export function stateOf(pr: MockPr, me: string = MOCK_ME): MockState {
  if (pr.merged) return 'Merged';
  if (pr.draft) return 'Draft';
  return pr.requestedReviewers.includes(me) ? 'Needs your review' : 'Needs review';
}

export const changedLines = (pr: MockPr): { additions: number; deletions: number } => ({
  additions: pr.files.reduce((n, f) => n + f.additions, 0),
  deletions: pr.files.reduce((n, f) => n + f.deletions, 0),
});
