// A fictional queue for `dev:mock`, the e2e run and the stories of the web: 50 open PRs across three GitHub organisations
// and two Azure DevOps projects (Contoso, Acme; fictional people). It carries its own score and signals, because ranking
// is not built yet (F01 and F02 proper). `factorsFor` below only keeps this fixture consistent (the points sum to the
// score): it is not the ranking and nothing else uses it. Which views a PR is in is not decided here: the fixture gives
// the facts (requests, responses, pushes) and `domain/views.ts` decides, as it does for any adapter.

import type { Principal, Ulid } from '@prdash/contracts';
import type { QueueAi, QueueAuthor, QueueFactor } from '@prdash/shared';
import type { RecordFile, ReviewFacts } from '../domain/views.js';
import type { QueueReadPort, QueueRecord } from '../domain/queue.js';
import { fixtureReadiness } from './fixture-readiness.js';

export const DEV_QUEUE_PRINCIPAL: Principal = { id: 'dev-local-user' as Ulid, kind: 'local' };

const HOUR = 3_600_000;
const BUDGET = 1000;

export interface Spec {
  source: 'github' | 'ado';
  org: string;
  repo: string;
  number: number;
  title: string;
  author: QueueAuthor;
  wait: number;
  p75: number;
  team?: string;
  risk: 'high' | 'medium' | 'low';
  riskFrom: string;
  add: number;
  del: number;
  files: number;
  ai: QueueAi | { state: 'findings-at'; high: number; medium: number; low: number; raised: boolean; hoursAgo: number; model: string } | { state: 'none-at'; hoursAgo: number; model: string };
  checks: 'pass' | 'fail' | 'running';
  appr: [number, number];
  threads?: number;
  conflict?: boolean;
  newCommits?: number;
  replies?: number;
  stack?: [number, number, string];
  workItem?: string;
  summary?: string;
  /** Cached comment text the queue search matches (AC-F02-4.1); never sent to a client. */
  comment?: string;
  /** What the fixture cannot derive: asked of this reviewer, asked of their team, their own PR, and when they last answered. */
  mine?: boolean;
  mineTeam?: boolean;
  authored?: boolean;
  /** Hours after the last push that this reviewer responded (they are no longer waited on), or before it when negative. */
  answered?: number;
  /** Hours after the last push that they were asked again. */
  reAsked?: number;
  mention?: boolean;
  /** Extra points for signals the fixture does not model one by one. */
  extra?: [string, number][];
}

const human = (name: string): QueueAuthor => ({ kind: 'human', name });
const agent = (agentName: string, directedBy?: string): QueueAuthor => ({ kind: 'agent', agent: agentName, ...(directedBy === undefined ? {} : { directedBy }) });

const GH_WEB = { source: 'github', org: 'contoso', repo: 'contoso/web-portal' } as const;
const GH_SEARCH = { source: 'github', org: 'contoso-labs', repo: 'contoso-labs/search-service' } as const;
const GH_DOCS = { source: 'github', org: 'acme', repo: 'acme/docs-site' } as const;
const ADO_BILL = { source: 'ado', org: 'contoso-eng/Billing', repo: 'Billing/billing-api' } as const;
const ADO_PLAT = { source: 'ado', org: 'contoso-eng/Platform', repo: 'Platform/infra-terraform' } as const;

const SPECS: readonly Spec[] = [
  {
    ...ADO_BILL, number: 4821, title: 'Add proration to mid-cycle plan changes', author: agent('Claude Code', 'Priya N.'), wait: 31, p75: 18, team: 'Billing', risk: 'high', riskFrom: 'src/billing/ledger/**',
    add: 612, del: 88, files: 14, ai: { state: 'findings-at', high: 1, medium: 2, low: 4, raised: true, hoursAgo: 2, model: 'Opus 5.5' }, checks: 'pass', appr: [0, 2], threads: 2, replies: 1, stack: [1, 2, 'Proration'],
    workItem: 'AB#18233 Proration for plan changes', summary: 'Computes prorated credit and charge lines when a customer changes plan mid-cycle. Adds ProrationCalculator and 41 tests.', mine: true, mineTeam: true,
    comment: 'Can we add an idempotency key to the ledger backfill before this merges?',
    extra: [['Blocks 1 stacked PR', 18], ['AI raised: 1 high-severity finding', 12]],
  },
  {
    ...GH_WEB, number: 2290, title: 'Fix session refresh race on tab wake', author: human('Marcus L.'), wait: 9, p75: 12, team: 'Web', risk: 'high', riskFrom: 'src/auth/**', add: 65, del: 22, files: 3,
    ai: { state: 'findings-at', high: 0, medium: 1, low: 0, raised: false, hoursAgo: 3, model: 'Opus 5.5' }, checks: 'pass', appr: [1, 2], threads: 1, newCommits: 3, replies: 1, workItem: '#1984 Users logged out after laptop sleep',
    summary: 'Serialises token refresh behind a single in-flight promise so two tabs waking together no longer both rotate the refresh token.', mine: true,
    extra: [['You reviewed before; new commits since', 26], ['Reply waiting on you', 12]],
  },
  {
    ...ADO_PLAT, number: 1310, title: 'Rotate storage account keys to managed identity', author: human('Dana K.'), wait: 20, p75: 18, team: 'Platform', risk: 'high', riskFrom: 'infra/identity/**', add: 140, del: 96, files: 9,
    ai: { state: 'none-at', hoursAgo: 5, model: 'Opus 5.5' }, checks: 'pass', appr: [1, 2], threads: 2, replies: 1, mine: true, mineTeam: true, workItem: 'AB#17002 Retire shared keys',
  },
  {
    ...ADO_BILL, number: 4822, title: 'Switch invoices to prorated lines', author: agent('Claude Code', 'Priya N.'), wait: 30, p75: 18, team: 'Billing', risk: 'high', riskFrom: 'src/billing/ledger/**', add: 210, del: 140, files: 8,
    ai: { state: 'not-run' }, checks: 'pass', appr: [0, 2], stack: [2, 2, 'Proration'], mine: true, mineTeam: true, workItem: 'AB#18233 Proration for plan changes',
    extra: [['Stacked on !4821', 4]],
  },
  {
    ...GH_DOCS, number: 418, title: 'Docs: update API rate limit table', author: agent('Claude Code', 'Ana R.'), wait: 3, p75: 12, team: 'Docs', risk: 'low', riskFrom: 'docs/**', add: 18, del: 6, files: 1,
    ai: { state: 'none-at', hoursAgo: 1, model: 'Sonnet 5.5' }, checks: 'pass', appr: [0, 1], mine: true,
  },
  {
    ...ADO_BILL, number: 932, title: 'Bump eslint-plugin-react to 7.37', author: agent('Dependabot'), wait: 6, p75: 18, team: 'Billing', risk: 'low', riskFrom: 'package.json (dev dependency)', add: 24, del: 24, files: 2,
    ai: { state: 'skipped', reason: 'Over the 20-runs-per-hour limit; queued for 14:00' }, checks: 'pass', appr: [0, 1], mine: true,
  },
  {
    ...GH_SEARCH, number: 1503, title: 'Add tests for synonym expansion edge cases', author: agent('Codex', 'Ana R.'), wait: 11, p75: 12, team: 'Search', risk: 'low', riskFrom: 'tests/**', add: 190, del: 0, files: 4,
    ai: { state: 'none-at', hoursAgo: 2, model: 'Sonnet 5.5' }, checks: 'pass', appr: [0, 1], mine: true,
  },
  {
    ...GH_WEB, number: 2301, title: 'Replace the hand-rolled date parser', author: human('Mina O.'), wait: 26, p75: 12, team: 'Web', risk: 'medium', riskFrom: 'src/dates/**', add: 740, del: 410, files: 22,
    ai: { state: 'findings-at', high: 0, medium: 3, low: 1, raised: true, hoursAgo: 4, model: 'Opus 5.5' }, checks: 'fail', appr: [0, 1], threads: 3, conflict: true, mine: true, mineTeam: true,
    summary: 'Swaps the local parser for the date library the platform team picked; touches every form.',
  },
  {
    ...GH_SEARCH, number: 1498, title: 'Reindex nightly with a smaller batch size', author: human('Tomas B.'), wait: 14, p75: 12, team: 'Search', risk: 'medium', riskFrom: 'src/index/**', add: 80, del: 31, files: 5,
    ai: { state: 'findings-at', high: 0, medium: 0, low: 2, raised: false, hoursAgo: 6, model: 'Sonnet 5.5' }, checks: 'pass', appr: [1, 1], mine: true,
  },
  {
    ...ADO_PLAT, number: 1322, title: 'Open the staging load balancer to the corporate range', author: agent('Claude Code'), wait: 40, p75: 18, team: 'Platform', risk: 'high', riskFrom: 'infra/network/**', add: 33, del: 5, files: 2,
    ai: { state: 'findings-at', high: 1, medium: 0, low: 0, raised: true, hoursAgo: 8, model: 'Opus 5.5' }, checks: 'pass', appr: [0, 2], mine: true, workItem: 'none linked',
    extra: [['Agent-authored, no owner', 10]],
  },
  {
    ...GH_WEB, number: 2311, title: 'Update the pricing page copy', author: human('Sofia A.'), wait: 2, p75: 12, team: 'Web', risk: 'low', riskFrom: 'content/**', add: 22, del: 18, files: 2,
    ai: { state: 'not-run' }, checks: 'running', appr: [0, 1], authored: true,
  },
  {
    ...GH_DOCS, number: 431, title: 'Rewrite the onboarding guide', author: human('Alex K.'), wait: 5, p75: 12, team: 'Docs', risk: 'low', riskFrom: 'docs/**', add: 1450, del: 900, files: 31,
    ai: { state: 'skipped', reason: 'Over the 5,000 line limit' }, checks: 'pass', appr: [1, 1], threads: 0, authored: true,
  },
] as const;

// A deterministic spread of ordinary PRs to reach fifty. Sizes, waits and checks vary so every view holds a few.
const GENERATED_TITLES = [
  'Cache the feature flag lookup per request', 'Handle empty carts in the checkout summary', 'Paginate the audit log endpoint', 'Add retry with backoff to the nightly export',
  'Fix off-by-one in the invoice page count', 'Move the session store behind an interface', 'Tighten the CSP for embedded widgets', 'Log slow queries above 500 ms',
  'Rename widget factory and update call sites', 'Document the release checklist', 'Add a health check route', 'Stop retrying on 4xx responses',
  'Show the plan name on the receipt', 'Split the settings module in two', 'Use a stable sort for ranked results', 'Add keyboard focus styles to the table',
  'Make the importer resumable', 'Remove the unused locale files', 'Validate webhook signatures before parsing', 'Bump the logging library to the next minor version',
  'Fix the timezone shown on the activity feed', 'Add a dry-run flag to the migration script', 'Compress exported reports', 'Clarify the error shown when a token expires',
  'Batch the notification emails', 'Add an index for the owner lookup', 'Fix flaky snapshot test in the search suite', 'Cut the cold start of the worker image',
  'Let admins pause a schedule', 'Show a spinner while the report loads', 'Reject uploads over the size limit early', 'Fall back to the cached rate when the API is slow',
  'Add unit tests for the tax rounding rules', 'Trim whitespace from imported names', 'Preload the first page of results', 'Use the shared button in the toolbar',
  'Explain the retention setting in the UI', 'Skip draft PRs when posting reminders',
] as const;
const REPOS = [GH_WEB, GH_SEARCH, GH_DOCS, ADO_BILL, ADO_PLAT] as const;
const PEOPLE = ['Sofia A.', 'Tomas B.', 'Mina O.', 'Luca M.', 'Avery P.', 'Priya N.', 'Marcus L.', 'Dana K.'] as const;
const TEAMS: Record<string, string> = { 'contoso/web-portal': 'Web', 'contoso-labs/search-service': 'Search', 'acme/docs-site': 'Docs', 'Billing/billing-api': 'Billing', 'Platform/infra-terraform': 'Platform' };

function generated(): Spec[] {
  let seed = 7;
  const next = (n: number): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  return GENERATED_TITLES.map((title, i): Spec => {
    const repo = REPOS[i % REPOS.length] as (typeof REPOS)[number];
    const isAgent = i % 5 === 2;
    const wait = 1 + next(40);
    const size = [12, 40, 95, 220, 480, 1200][next(6)] as number;
    const risk = (['low', 'low', 'medium', 'high'] as const)[next(4)] as 'low' | 'medium' | 'high';
    const checks = (['pass', 'pass', 'pass', 'fail', 'running'] as const)[next(5)] as 'pass' | 'fail' | 'running';
    const need = risk === 'high' ? 2 : 1;
    const have = next(need + 1);
    const ai: Spec['ai'] =
      next(4) === 0
        ? { state: 'not-run' }
        : next(5) === 0
          ? { state: 'skipped', reason: 'Over the 20-runs-per-hour limit' }
          : next(3) === 0
            ? { state: 'findings-at', high: risk === 'high' ? 1 : 0, medium: next(3), low: next(3), raised: next(2) === 0, hoursAgo: 1 + next(20), model: 'Sonnet 5.5' }
            : { state: 'none-at', hoursAgo: 1 + next(20), model: 'Sonnet 5.5' };
    return {
      ...repo,
      number: 100 + i * 7 + next(5),
      title,
      author: isAgent ? agent(['Claude Code', 'Codex', 'Dependabot'][next(3)] as string, next(3) === 0 ? undefined : (PEOPLE[next(PEOPLE.length)] as string)) : human(PEOPLE[next(PEOPLE.length)] as string),
      wait,
      p75: [12, 18, 24][next(3)] as number,
      team: TEAMS[repo.repo] as string,
      risk,
      riskFrom: risk === 'low' ? 'docs/**, tests/**' : risk === 'medium' ? 'src/**' : 'src/auth/**',
      add: Math.round(size * 0.7),
      del: Math.round(size * 0.3),
      files: 1 + Math.round(size / 60),
      ai,
      checks,
      appr: [have, need],
      threads: next(4) === 0 ? 1 + next(2) : 0,
      conflict: next(12) === 0,
      newCommits: next(5) === 0 ? 1 + next(3) : 0,
      replies: next(6) === 0 ? 1 : 0,
      mine: i % 3 !== 0,
      mineTeam: i % 4 === 1,
      authored: i % 9 === 4,
      ...(i % 3 !== 0 && i % 11 === 5 ? { answered: 1 } : {}),
      ...(i % 3 !== 0 && i % 11 === 8 ? { answered: 1, reAsked: 2 } : {}),
      mention: i % 13 === 6,
    };
  });
}

function factorsFor(s: Spec): QueueFactor[] {
  const out: QueueFactor[] = [];
  const over = s.wait - s.p75;
  if (over > 0) out.push({ label: `Past p75 wait (${s.wait}h vs ${s.p75}h)`, points: Math.min(32, 6 + over) });
  else out.push({ label: `Waiting ${s.wait}h, within the ${s.p75}h p75`, points: Math.max(1, Math.round(s.wait / 4)) });
  for (const [label, points] of s.extra ?? []) out.push({ label, points });
  if ((s.replies ?? 0) > 0 && !(s.extra ?? []).some(([l]) => l.startsWith('Reply'))) out.push({ label: 'Reply waiting on you', points: 12 });
  if ((s.newCommits ?? 0) > 0 && !(s.extra ?? []).some(([l]) => l.startsWith('You reviewed'))) out.push({ label: 'You reviewed before; new commits since', points: 10 + (s.newCommits ?? 0) });
  if (s.risk === 'high') out.push({ label: `High-risk path: ${s.riskFrom}`, points: 15 });
  if (s.risk === 'medium') out.push({ label: `Medium-risk path: ${s.riskFrom}`, points: 5 });
  if (s.ai.state === 'findings-at' && s.ai.high > 0 && !(s.extra ?? []).some(([l]) => l.startsWith('AI'))) out.push({ label: 'AI raised: high-severity finding', points: 12 });
  if (s.checks === 'pass' && !s.conflict) out.push({ label: 'Checks green, no conflicts', points: 5 });
  if (s.checks === 'fail') out.push({ label: 'Checks failing', points: -4 });
  const lines = s.add + s.del;
  out.push(lines > BUDGET ? { label: `Over the size budget (${lines.toLocaleString('en-US')} lines)`, points: -8 } : { label: `Small change (${lines} lines)`, points: lines < 100 ? 8 : 3 });
  return out;
}

/** This reviewer's relation to the PR. The last push was two hours ago; a PR with new commits was last reviewed before it. */
function factsFor(s: Spec, now: number): ReviewFacts {
  const lastPushAt = now - 2 * HOUR;
  const answeredAt = s.answered !== undefined ? lastPushAt + s.answered * HOUR / 4 : (s.newCommits ?? 0) > 0 ? lastPushAt - 6 * HOUR : undefined;
  return {
    requestedMe: s.mine === true,
    requestedTeam: s.mineTeam === true,
    lastPushAt,
    ...(s.reAsked === undefined ? {} : { reRequestedAt: lastPushAt + s.reAsked * HOUR / 4 }),
    ...(answeredAt === undefined ? {} : { myLastResponseAt: answeredAt }),
    mentionsMe: s.mention === true,
    authoredByMe: s.authored === true,
  };
}

/**
 * The changed files a fixture PR is made of, with their kinds, from what its risk came from: a docs PR is docs, a tests PR is tests, a
 * dependency bump is a manifest and its lockfile, and anything else is source under the path that made it risky. The fast path's
 * file rule reads these (F17 T016).
 */
export function filesFor(spec: Pick<Spec, 'riskFrom' | 'files'>): RecordFile[] {
  const from = spec.riskFrom;
  if (from.startsWith('package.json')) return [{ path: 'package.json', kind: 'manifest', status: 'modified' }, { path: 'package-lock.json', kind: 'lockfile', status: 'modified' }];
  const n = Math.max(1, spec.files);
  const kindAt = (i: number): { dir: string; kind: string; ext: string } => {
    if (from === 'docs/**, tests/**') return i % 2 === 0 ? { dir: 'docs', kind: 'docs', ext: 'md' } : { dir: 'tests', kind: 'test', ext: 'test.ts' };
    if (from.startsWith('docs/') || from.startsWith('content/')) return { dir: from.replace('/**', ''), kind: 'docs', ext: 'md' };
    if (from.startsWith('tests/')) return { dir: 'tests', kind: 'test', ext: 'test.ts' };
    return { dir: from.replace('/**', ''), kind: 'source', ext: 'ts' };
  };
  return Array.from({ length: n }, (_, i) => {
    const k = kindAt(i);
    return { path: `${k.dir}/file-${String(i + 1)}.${k.ext}`, kind: k.kind, status: 'modified' };
  });
}

/** The rule that set the fixture row's tier and the first changed path it matched, as `facts.risk` gives them for a real PR. */
const RISK_RULE = { high: 'High: sensitive paths', medium: 'Medium: source code', low: 'Low: docs, tests and lockfiles only' } as const;
function riskRuleOf(spec: Spec): { riskRule?: string; riskPath?: string } {
  const path = spec.risk === 'low' ? undefined : filesFor(spec)[0]?.path;
  return { riskRule: RISK_RULE[spec.risk], ...(path === undefined ? {} : { riskPath: path }) };
}

function build(spec: Spec, now: number): QueueRecord {
  const ai: QueueRecord['ai'] =
    spec.ai.state === 'findings-at'
      ? { state: 'findings', high: spec.ai.high, medium: spec.ai.medium, low: spec.ai.low, raised: spec.ai.raised, model: spec.ai.model, ranAt: now - spec.ai.hoursAgo * HOUR }
      : spec.ai.state === 'none-at'
        ? { state: 'none', model: spec.ai.model, ranAt: now - spec.ai.hoursAgo * HOUR }
        : spec.ai;
  const factors = factorsFor(spec);
  const [prefix, url] =
    spec.source === 'github'
      ? [`gh:github.com/${spec.repo}#${spec.number}`, `https://github.com/${spec.repo}/pull/${spec.number}`]
      : [`ado:dev.azure.com/${spec.org}/${spec.repo.split('/')[1]}!${spec.number}`, `https://dev.azure.com/${spec.org}/_git/${spec.repo.split('/')[1]}/pullrequest/${spec.number}`];
  return {
    prKey: prefix,
    source: spec.source,
    org: spec.org,
    repo: spec.repo,
    number: spec.number,
    title: spec.title,
    url,
    author: spec.author,
    waitHours: spec.wait,
    p75Hours: spec.p75,
    p75From: spec.team === 'Docs' ? 'default' : 'team',
    ...(spec.team === undefined ? {} : { team: spec.team }),
    size: { added: spec.add, deleted: spec.del, files: spec.files, budget: BUDGET },
    risk: spec.risk,
    riskFrom: spec.riskFrom,
    ...riskRuleOf(spec),
    ai,
    checks: spec.checks,
    approvals: { have: spec.appr[0], need: spec.appr[1] },
    openThreads: spec.threads ?? 0,
    conflict: spec.conflict === true,
    readiness: fixtureReadiness(spec),
    newCommits: spec.newCommits ?? 0,
    repliesWaiting: spec.replies ?? 0,
    ...(spec.stack === undefined ? {} : { stack: { position: spec.stack[0], of: spec.stack[1], name: spec.stack[2] } }),
    ...(spec.workItem === undefined ? {} : { workItem: spec.workItem }),
    ...(spec.summary === undefined ? {} : { summary: spec.summary }),
    ...(spec.comment === undefined ? {} : { searchText: spec.comment }),
    score: factors.reduce((sum, f) => sum + f.points, 0),
    factors,
    facts: factsFor(spec, now),
    files: filesFor(spec),
  };
}

/** The fixture as a read port. Times are relative to `now`, so ages and "ran 2 hours ago" stay true whenever it runs. */
export function createFixtureQueuePort(now: number = Date.now()): QueueReadPort {
  const records = [...SPECS, ...generated()].map((s) => build(s, now));
  return { list: () => Promise.resolve(records.map((r) => structuredClone(r))) };
}
