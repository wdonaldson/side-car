// A small fictional queue for the stories and tests of the Full queue screen (Contoso and Acme only). The service's own
// data comes from the dev fixture; this is only what these need, and it does not rank: the order is the order written.
import { ApiError, type ApiClient, type QueueItem, type QueueQuery, type QueueResponse, type QueueViewInfo } from '@prdash/shared';

export const NOW = Date.UTC(2026, 11, 16, 12, 0, 0);

const base = {
  org: 'contoso',
  p75From: 'team' as const,
  newCommits: 0,
  repliesWaiting: 0,
  checks: 'pass' as const,
  approvals: { have: 0, need: 1 },
  openThreads: 0,
  conflict: false,
  riskFrom: 'default for this repo',
};

export const ITEMS: QueueItem[] = [
  { ...base, prKey: 'gh:contoso/billing-api#412', source: 'github', repo: 'contoso/billing-api', number: 412, team: 'Billing', title: 'Add proration to mid-cycle plan changes', url: 'https://github.com/contoso/billing-api/pull/412', author: { kind: 'human', name: 'Priya Raman' }, waitHours: 31, p75Hours: 24, size: { added: 340, deleted: 62, files: 7, budget: 500 }, risk: 'high', riskFrom: 'src/billing/**', ai: { state: 'findings', high: 1, medium: 2, low: 0, raised: true, model: 'Fictional model', ranAt: NOW - 5 * 3_600_000 }, checks: 'fail', openThreads: 2, score: 92, factors: [{ label: 'Waiting past p75', points: 40 }, { label: 'High risk path', points: 30 }, { label: 'AI findings raised it', points: 12 }, { label: 'Size', points: 10 }] },
  { ...base, prKey: 'ado:contoso/Payroll/payroll-svc#88', source: 'ado', org: 'Payroll', repo: 'Payroll/payroll-svc', number: 88, team: 'Payroll', title: 'Retry failed payslip exports', url: 'https://dev.azure.com/contoso/Payroll/_git/payroll-svc/pullrequest/88', author: { kind: 'agent', agent: 'Codex', directedBy: 'Tomas Berg' }, waitHours: 9, p75Hours: 24, size: { added: 90, deleted: 12, files: 3, budget: 500 }, risk: 'medium', ai: { state: 'none', model: 'Fictional model', ranAt: NOW - 3_600_000 }, approvals: { have: 1, need: 1 }, score: 61, factors: [{ label: 'Replies waiting on you', points: 35 }, { label: 'Medium risk path', points: 16 }, { label: 'Size', points: 10 }], newCommits: 2, repliesWaiting: 1 },
  { ...base, prKey: 'gh:acme/web-app#77', source: 'github', org: 'acme', repo: 'acme/web-app', number: 77, title: 'Rename widgets', url: 'https://github.com/acme/web-app/pull/77', author: { kind: 'agent', agent: 'Claude' }, waitHours: 70, p75Hours: 24, p75From: 'default', size: { added: 900, deleted: 400, files: 31, budget: 500 }, risk: 'low', ai: { state: 'skipped', reason: 'Over the 1,000 line limit' }, checks: 'running', conflict: true, score: 44, factors: [{ label: 'Waiting past p75', points: 50 }, { label: 'Unowned agent PR', points: 4 }, { label: 'Large change', points: -10 }] },
  { ...base, prKey: 'gh:contoso/web-app#301', source: 'github', repo: 'contoso/web-app', number: 301, team: 'Web', title: 'Fix the export timeout', url: 'https://github.com/contoso/web-app/pull/301', author: { kind: 'human', name: 'Lena Okafor' }, waitHours: 3, p75Hours: 24, size: { added: 12, deleted: 4, files: 1, budget: 500 }, risk: 'low', ai: { state: 'not-run' }, approvals: { have: 1, need: 1 }, score: 20, factors: [{ label: 'Low risk', points: 12 }, { label: 'Small change', points: 8 }] },
];

export const VIEWS: QueueViewInfo[] = [
  { id: 'mine', label: 'Waiting on me', group: 'My queue', hint: 'PRs that need you right now, best score first.', count: ITEMS.length, criterionId: 'view.waiting-on-me', version: 2 },
  { id: 'stale', label: 'Past p75 wait', group: 'Attention', hint: 'PRs waiting longer than their team usually takes.', count: 2, criterionId: 'view.past-p75-wait', version: 1 },
  { id: 'gh', label: 'GitHub', group: 'Sources', hint: 'Every open PR on GitHub.', count: 3, criterionId: 'view.github', version: 2 },
  { id: 'ado', label: 'Azure DevOps', group: 'Sources', hint: 'Every open PR on Azure DevOps.', count: 1, criterionId: 'view.azure-devops', version: 2 },
  { id: 'all', label: 'All open', group: 'Sources', hint: 'Every open PR, from every source.', count: ITEMS.length, criterionId: 'view.all-open', version: 2 },
];

export interface FakeQueueOptions {
  items?: QueueItem[];
  /** The first read fails with this. */
  fail?: ApiError;
  /** The read never answers: the loading state. */
  never?: boolean;
  /** What the service says it holds in all. */
  all?: number;
  /** How many drafts it says it left out. */
  hiddenDrafts?: number;
}

/** An in-memory stand-in for `GET /queue`: the items of a view are the first ones that fit, in the order written. */
export function fakeQueueApi(opts: FakeQueueOptions = {}): ApiClient & { asked: QueueQuery[]; setViews: (next: QueueViewInfo[]) => void } {
  const items = opts.items ?? ITEMS;
  const asked: QueueQuery[] = [];
  let views = VIEWS;
  let fail = opts.fail;
  return {
    asked,
    /** What the service says the views are from now on: a criterion changed. */
    setViews: (next: QueueViewInfo[]) => {
      views = next;
    },
    queue: (query: QueueQuery = {}): Promise<QueueResponse> => {
      asked.push(query);
      if (opts.never === true) return new Promise<QueueResponse>(() => undefined);
      if (fail !== undefined) {
        const e = fail;
        fail = undefined;
        return Promise.reject(e);
      }
      const view = query.view ?? 'mine';
      const pick = items
        .filter((i) => (view === 'gh' ? i.source === 'github' : view === 'ado' ? i.source === 'ado' : view === 'stale' ? i.waitHours > i.p75Hours : true))
        .filter((i) => query.source === undefined || i.source === query.source)
        .filter((i) => query.risk === undefined || i.risk === query.risk)
        .filter((i) => query.q === undefined || i.title.toLowerCase().includes(query.q.toLowerCase()));
      return Promise.resolve({ view, items: pick.slice(0, query.limit === undefined ? 50 : Number(query.limit)), total: pick.length, views, all: opts.all ?? items.length, hiddenDrafts: opts.hiddenDrafts ?? 0 });
    },
  } as unknown as ApiClient & { asked: QueueQuery[]; setViews: (next: QueueViewInfo[]) => void };
}

/** An Azure DevOps PR: the service gives the changed files without line counts, so the size is not known, only the files. */
export const NO_LINE_COUNTS_ITEM: QueueItem = {
  ...ITEMS[0] as QueueItem,
  prKey: 'ado:dev.azure.com/contoso/billing/billing-api#2001',
  source: 'ado',
  org: 'billing',
  repo: 'billing/billing-api',
  number: 2001,
  title: 'Round invoice totals to the currency minor unit',
  url: 'https://dev.azure.com/contoso/billing/_git/billing-api/pullrequest/2001',
  size: { added: 'unknown', deleted: 'unknown', files: 3, budget: 400 },
};

/** A PR read from a real source: what the app does not know yet is "unknown", never a number or a good state. */
export const UNKNOWN_ITEM: QueueItem = {
  ...base,
  prKey: 'gh:contoso/jobs#12',
  source: 'github',
  org: 'contoso',
  repo: 'contoso/jobs',
  number: 12,
  title: 'Add retry with backoff to the nightly export',
  url: 'https://github.com/contoso/jobs/pull/12',
  author: { kind: 'agent', agent: 'Autofix Agent', ownerUnknown: true },
  waitHours: 96,
  p75Hours: 24,
  p75From: 'default',
  size: { added: 63, deleted: 6, files: 2, budget: 400 },
  risk: 'unknown',
  riskFrom: 'not assessed yet',
  ai: { state: 'not-run' },
  checks: 'none',
  approvals: { have: 0, need: 'unknown' },
  conflict: 'unknown',
  newCommits: 'unknown',
  repliesWaiting: 'unknown',
  score: 65,
  factors: [{ label: 'Past p75 wait (96h vs the default 24h)', points: 65 }, { label: 'Not scored, unknown: replies waiting on you, commits since you reviewed, checks (none reported), who directs the agent', points: 0 }],
};

/** An in-memory stand-in for the queue settings routes: the switch as it stands, and a save that can be made to fail. */
export function fakeQueueSettingsApi(opts: { showDrafts?: boolean; failSave?: ApiError; failLoad?: ApiError } = {}): Pick<ApiClient, 'queueSettings' | 'setQueueSettings'> & { saved: boolean[] } {
  let showDrafts = opts.showDrafts ?? false;
  const saved: boolean[] = [];
  return {
    saved,
    queueSettings: () => (opts.failLoad === undefined ? Promise.resolve({ showDrafts }) : Promise.reject(opts.failLoad)),
    setQueueSettings: (body: { showDrafts: boolean }) => {
      if (opts.failSave !== undefined) return Promise.reject(opts.failSave);
      showDrafts = body.showDrafts;
      saved.push(showDrafts);
      return Promise.resolve({ showDrafts });
    },
  };
}
