import { createHash } from 'node:crypto';
import { BENCHMARKS, bandFor, benchmarkFor, type Band, type Benchmark } from './benchmarks.js';
import type { Calendar, FactsResult, Platform, PrFacts } from './facts.js';
import { rate, spread } from './stats.js';

/**
 * The local baseline (docs/research/review-benchmarks.md section 4, #147): team-level aggregates of how review flows today,
 * computed from platform timestamps, with a coverage line. Pure: facts, a config, a run date and a calendar in; a report
 * out. No names, titles, branches, paths or code leave this module: only team labels, metric values and counts.
 */
export const BASELINE_SCHEMA = 'prdash-baseline/1';
export const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

export type Origin = 'human' | 'ai_assisted' | 'agent' | 'dependency_bot' | 'other_bot' | 'unknown';
/** `all` is every origin except dependency bots (they are reported on their own and left out of team medians). */
export type OriginRow = Origin | 'all';

export interface TeamConfig {
  team: string;
  /** Exact repo ids (`org/repo`, `org/project/repo`), or a prefix ending in `/` (`org/`, `org/project/`). */
  repos: string[];
}

export interface BaselineConfig {
  teams: TeamConfig[];
  /** The team for a repo no entry lists. */
  defaultTeam?: string;
  windowDays?: number;
  agentLogins?: string[];
  agentBranchPrefixes?: string[];
  /** A cell with fewer PRs than this is suppressed. Default 10. */
  minCell?: number;
  /** PRs over this many changed lines are reported separately. Default 5,000. */
  massChangeLines?: number;
}

export const DEFAULTS = {
  windowDays: 90,
  minCell: 10,
  massChangeLines: 5000,
  defaultTeam: 'Unassigned',
  agentBranchPrefixes: ['copilot/', 'codex/', 'claude/', 'cursor/', 'devin/', 'autofix/'],
} as const;

const DEPENDENCY_BOT = /dependabot|renovate|snyk|greenkeeper/i;
const loginKey = (login: string): string => login.toLowerCase().replace(/\[bot\]$/, '');

export function classifyOrigin(pr: Pick<PrFacts, 'authorLogin' | 'authorIsBot' | 'labels' | 'headRef' | 'coAuthoredByAi'>, config: Pick<BaselineConfig, 'agentLogins' | 'agentBranchPrefixes'> = {}): Origin {
  if (pr.authorLogin === '') return 'unknown';
  if (DEPENDENCY_BOT.test(pr.authorLogin)) return 'dependency_bot';
  const logins = (config.agentLogins ?? []).map(loginKey);
  const prefixes = config.agentBranchPrefixes ?? DEFAULTS.agentBranchPrefixes;
  if (logins.includes(loginKey(pr.authorLogin)) || prefixes.some((p) => pr.headRef.startsWith(p)) || pr.labels.includes('agent-authored')) return 'agent';
  if (pr.authorIsBot) return 'other_bot';
  return pr.coAuthoredByAi ? 'ai_assisted' : 'human';
}

export function teamOf(repo: string, config: Pick<BaselineConfig, 'teams' | 'defaultTeam'>): string {
  for (const t of config.teams) if (t.repos.some((p) => (p.endsWith('/') ? repo.startsWith(p) : repo === p))) return t.team;
  return config.defaultTeam ?? DEFAULTS.defaultTeam;
}

// ---- cells -------------------------------------------------------------------------------------------------------------

export type Cell =
  | { n: number; suppressed: true }
  | { n: number; p50: number; p75: number; p90: number; mean: number; band?: Band }
  | { n: number; rate: number }
  | { n: number; count: number };

export type Clock = 'wall' | 'biz' | 'none';
export type Unit = 'h' | 'lines' | 'files' | 'rounds' | 'comments' | 'comments_per_100_lines' | 'rate' | 'count';

export interface MetricRow {
  /** `pickup`, `size_lines`, ... without the clock. */
  metric: string;
  unit: Unit;
  clock: Clock;
  cell: Cell;
}

/** The JSON key: `pickup_h_biz` for a duration, the bare name otherwise. */
export const metricKey = (m: Pick<MetricRow, 'metric' | 'unit' | 'clock'>): string => (m.unit === 'h' ? `${m.metric}_h_${m.clock}` : m.metric);

export interface TeamEntry {
  team: string;
  platform: Platform;
  origin: OriginRow;
  prs: number;
  metrics: Record<string, Cell>;
}

export interface Coverage {
  prs_seen: number;
  prs_measured: number;
  excluded: { dependency_bot: number; mass_change: number; abandoned: number; draft: number; api_error: number };
  draft_ready_time_inferred: number;
  origin_unknown_share: number;
  biz_hours_configured: boolean;
  biz_hours_teams: { configured: number; total: number };
  /** Metrics no PR of a platform could supply (for example size on Azure DevOps, which needs a local clone). */
  metrics_unavailable: { platform: Platform; metric: string }[];
  sources_failed: string[];
}

export interface BaselineReport {
  schema: typeof BASELINE_SCHEMA;
  kind: 'review-baseline';
  run_date: string;
  window: { start: string; end: string; days: number };
  config_sha256: string;
  tool_version: string;
  source: string;
  coverage: Coverage;
  coverage_line: string;
  teams: TeamEntry[];
  benchmarks: { metric: string; stat: 'p75'; elite: string; good: string; fair: string; needs_focus: string; source: string }[];
}

export interface BaselineInput {
  facts: FactsResult;
  sourceId: string;
  config: BaselineConfig;
  /** `YYYY-MM-DD`: the window ends at 00:00 UTC on this date. */
  runDate: string;
  /** A team's calendar, or null when none is configured: its durations are then wall-clock only. */
  calendarFor(team: string): Calendar | null;
  toolVersion: string;
}

const hours = (ms: number): number => Math.max(0, ms) / HOUR_MS;

interface Cut { name: string; from: (p: PrFacts) => number | null; to: (p: PrFacts) => number | null }
const DURATIONS: readonly Cut[] = [
  { name: 'pickup', from: (p) => p.readyAt, to: (p) => p.firstReviewAt },
  { name: 'review', from: (p) => p.firstReviewAt, to: (p) => p.mergedAt },
  { name: 'approve', from: (p) => p.firstReviewAt, to: (p) => p.firstApprovalAt },
  { name: 'merge', from: (p) => p.firstApprovalAt, to: (p) => p.mergedAt },
  { name: 'time_to_merge', from: (p) => p.readyAt, to: (p) => p.mergedAt },
  { name: 'pr_cycle', from: (p) => p.firstCommitAt, to: (p) => p.mergedAt },
];

/** The metric rows for one group: the PRs ready in the window, and `aging`, the open ones from before it (counted only for waiting). `minCell` suppresses a thin cell. */
function metricsFor(prs: readonly PrFacts[], aging: readonly PrFacts[], windowEnd: number, calendar: Calendar | null, minCell: number): MetricRow[] {
  const rows: MetricRow[] = [];
  const cell = (c: Cell): Cell => (c.n < minCell ? { n: c.n, suppressed: true } : c);
  const timed = prs.filter((p) => p.state !== 'abandoned');

  for (const cut of DURATIONS) {
    const pairs = timed.flatMap((p) => {
      const a = cut.from(p);
      const b = cut.to(p);
      return a === null || b === null ? [] : [[a, b] as const];
    });
    rows.push({ metric: cut.name, unit: 'h', clock: 'wall', cell: cell(spread(pairs.map(([a, b]) => hours(b - a)))) });
    if (calendar) rows.push({ metric: cut.name, unit: 'h', clock: 'biz', cell: cell(spread(pairs.map(([a, b]) => calendar.businessMs(a, b) / HOUR_MS))) });
  }

  const nums = (f: (p: PrFacts) => number | null): number[] => timed.flatMap((p) => { const v = f(p); return v === null ? [] : [v]; });
  rows.push({ metric: 'size_lines', unit: 'lines', clock: 'none', cell: cell(spread(nums((p) => p.changedLines))) });
  rows.push({ metric: 'files_changed', unit: 'files', clock: 'none', cell: cell(spread(nums((p) => p.changedFiles))) });
  rows.push({ metric: 'review_rounds', unit: 'rounds', clock: 'none', cell: cell(spread(nums((p) => p.reviewRounds))) });

  const merged = prs.filter((p) => p.state === 'merged');
  const approved = merged.filter((p) => p.humanApprovals > 0);
  const share = (set: readonly PrFacts[], hit: (p: PrFacts) => boolean): Cell => cell(rate(set.filter(hit).length, set.length));
  rows.push({ metric: 'no_comment_approval', unit: 'rate', clock: 'none', cell: share(approved, (p) => p.humanComments === 0) });
  rows.push({ metric: 'merged_without_human_approval', unit: 'rate', clock: 'none', cell: share(merged, (p) => p.humanApprovals === 0) });
  const resolved = prs.filter((p) => p.state !== 'open' || windowEnd - p.readyAt > 30 * DAY_MS);
  rows.push({ metric: 'acceptance_30d', unit: 'rate', clock: 'none', cell: share(resolved, (p) => p.state === 'merged' && p.mergedAt !== null && p.mergedAt - p.readyAt <= 30 * DAY_MS) });
  const watched = merged.filter((p) => p.revertedWithin30d !== null);
  rows.push({ metric: 'revert_30d', unit: 'rate', clock: 'none', cell: share(watched, (p) => p.revertedWithin30d === true) });

  rows.push({ metric: 'human_comments_per_pr', unit: 'comments', clock: 'none', cell: cell(spread(merged.map((p) => p.humanComments))) });
  rows.push({ metric: 'comments_per_100_lines', unit: 'comments_per_100_lines', clock: 'none', cell: cell(spread(merged.flatMap((p) => (p.changedLines !== null && p.changedLines > 0 ? [(p.humanComments / p.changedLines) * 100] : [])))) });

  // Still waiting at the window's end: the ones ready in the window, and the older ones that never got a review.
  const open = [...prs.filter((p) => p.state === 'open'), ...aging];
  const waitingFor = (days: number): number =>
    open.filter((p) => p.firstReviewAt === null && (calendar ? calendar.businessMs(p.readyAt, windowEnd) >= days * calendar.dayMs : windowEnd - p.readyAt >= days * DAY_MS)).length;
  rows.push({ metric: 'open_unreviewed_over_1bd', unit: 'count', clock: 'none', cell: cell({ n: open.length, count: waitingFor(1) }) });
  rows.push({ metric: 'open_unreviewed_over_3bd', unit: 'count', clock: 'none', cell: cell({ n: open.length, count: waitingFor(3) }) });
  return rows;
}

const pad = (n: number): string => String(n).padStart(2, '0');
const dateOf = (t: number): string => { const d = new Date(t); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };

const canonical = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) => (x !== null && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));

export function computeBaseline(input: BaselineInput): BaselineReport {
  const { config } = input;
  const days = config.windowDays ?? DEFAULTS.windowDays;
  const minCell = config.minCell ?? DEFAULTS.minCell;
  const mass = config.massChangeLines ?? DEFAULTS.massChangeLines;
  const end = Date.parse(`${input.runDate}T00:00:00Z`);
  if (Number.isNaN(end)) throw new Error(`"${input.runDate}" is not a date (YYYY-MM-DD)`);
  const start = end - days * DAY_MS;

  const excluded = { dependency_bot: 0, mass_change: 0, abandoned: 0, draft: 0, api_error: input.facts.errors.length };
  let inferred = 0;
  const measured: { pr: PrFacts; team: string; origin: Origin }[] = [];
  const openAging: { pr: PrFacts; team: string; origin: Origin }[] = [];
  let seen = input.facts.errors.length;

  for (const pr of input.facts.prs) {
    const inWindow = pr.readyAt >= start && pr.readyAt < end;
    const team = teamOf(pr.repo, config);
    const origin = classifyOrigin(pr, config);
    if (pr.draft) { if (inWindow) { seen++; excluded.draft++; } continue; }
    if (!inWindow) {
      if (pr.state === 'open' && pr.readyAt < start) openAging.push({ pr, team, origin }); // for the aging counts only
      continue;
    }
    seen++;
    if (pr.changedLines !== null && pr.changedLines > mass) { excluded.mass_change++; continue; }
    if (pr.readyInferred) inferred++;
    if (pr.state === 'abandoned') excluded.abandoned++;
    if (origin === 'dependency_bot') excluded.dependency_bot++;
    measured.push({ pr, team, origin });
  }

  // Groups: team x platform x origin, plus `all` (every origin but dependency bots).
  interface Group { team: string; platform: Platform; origin: OriginRow; prs: PrFacts[]; aging: PrFacts[] }
  const groups = new Map<string, Group>();
  const add = (team: string, platform: Platform, origin: OriginRow, pr: PrFacts, old: boolean): void => {
    const key = `${team}\u0000${platform}\u0000${origin}`;
    const g = groups.get(key) ?? { team, platform, origin, prs: [], aging: [] };
    (old ? g.aging : g.prs).push(pr);
    groups.set(key, g);
  };
  const place = (m: { pr: PrFacts; team: string; origin: Origin }, old: boolean): void => {
    add(m.team, m.pr.platform, m.origin, m.pr, old);
    if (m.origin !== 'dependency_bot') add(m.team, m.pr.platform, 'all', m.pr, old);
  };
  measured.forEach((m) => place(m, false));
  openAging.forEach((m) => place(m, true));

  const teamNames = [...new Set([...groups.values()].map((g) => g.team))].sort();
  const calendars = new Map(teamNames.map((t) => [t, input.calendarFor(t)] as const));
  const teams: TeamEntry[] = [...groups.values()]
    .sort((a, b) => a.team.localeCompare(b.team) || a.platform.localeCompare(b.platform) || a.origin.localeCompare(b.origin))
    .map((g) => {
      const metrics: Record<string, Cell> = {};
      for (const row of metricsFor(g.prs, g.aging, end, calendars.get(g.team) ?? null, minCell)) {
        const key = metricKey(row);
        const bm = benchmarkFor(key);
        metrics[key] = bm && 'p75' in row.cell ? { ...row.cell, band: bandFor(bm, row.cell.p75) } : row.cell;
      }
      return { team: g.team, platform: g.platform, origin: g.origin, prs: g.prs.length, metrics };
    });

  // Coverage: what was measured, what was left out and why, and what could not be measured at all.
  const platforms = [...new Set(measured.map((m) => m.pr.platform))].sort();
  const unavailable: Coverage['metrics_unavailable'] = [];
  for (const platform of platforms) {
    const prs = measured.filter((m) => m.pr.platform === platform).map((m) => m.pr);
    if (prs.every((p) => p.changedLines === null)) unavailable.push({ platform, metric: 'size_lines' });
    if (prs.every((p) => p.firstCommitAt === null)) unavailable.push({ platform, metric: 'pr_cycle' });
    if (prs.every((p) => p.reviewRounds === null)) unavailable.push({ platform, metric: 'review_rounds' });
    if (prs.every((p) => p.revertedWithin30d === null)) unavailable.push({ platform, metric: 'revert_30d' });
  }
  const configured = teamNames.filter((t) => calendars.get(t) !== null).length;
  const unknown = measured.filter((m) => m.origin === 'unknown').length;
  const coverage: Coverage = {
    prs_seen: seen,
    prs_measured: measured.length,
    excluded,
    draft_ready_time_inferred: inferred,
    origin_unknown_share: measured.length === 0 ? 0 : Math.round((unknown / measured.length) * 1000) / 1000,
    biz_hours_configured: teamNames.length > 0 && configured === teamNames.length,
    biz_hours_teams: { configured, total: teamNames.length },
    metrics_unavailable: unavailable,
    sources_failed: [...input.facts.sourcesFailed],
  };

  const sha = createHash('sha256')
    .update(canonical({ config: { ...config, windowDays: days, minCell, massChangeLines: mass }, calendars: teamNames.map((t) => [t, calendars.get(t)?.id ?? null]) }))
    .digest('hex');

  return {
    schema: BASELINE_SCHEMA,
    kind: 'review-baseline',
    run_date: input.runDate,
    window: { start: dateOf(start), end: dateOf(end), days },
    config_sha256: sha,
    tool_version: input.toolVersion,
    source: input.sourceId,
    coverage,
    coverage_line: coverageLine(coverage, teamNames.length, platforms.length),
    teams,
    benchmarks: BENCHMARKS.map(benchmarkEntry),
  };
}

const benchmarkEntry = (b: Benchmark) => ({ metric: b.metric, stat: b.stat, elite: b.text.elite, good: b.text.good, fair: b.text.fair, needs_focus: b.text.needsFocus, source: b.source });

const plural = (n: number, one: string, many: string = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

export function coverageLine(c: Coverage, teams: number, platforms: number): string {
  const pct = c.prs_seen === 0 ? 0 : Math.round((c.prs_measured / c.prs_seen) * 100);
  const parts = [
    `Coverage: ${c.prs_measured.toLocaleString('en-US')} of ${c.prs_seen.toLocaleString('en-US')} PRs measured (${pct}%) across ${plural(teams, 'team')} / ${plural(platforms, 'platform')}`,
    `excluded ${c.excluded.dependency_bot} dependency-bot, ${c.excluded.mass_change} mass-change, ${c.excluded.api_error} API errors, ${plural(c.excluded.draft, 'draft')}, ${c.excluded.abandoned} abandoned from time metrics`,
    `draft ready time inferred for ${c.draft_ready_time_inferred} ADO PRs`,
    `origin unknown ${Math.round(c.origin_unknown_share * 100)}%`,
    c.biz_hours_teams.total === 0 ? 'business hours: no teams' : `business hours: configured for ${c.biz_hours_teams.configured} of ${c.biz_hours_teams.total} teams${c.biz_hours_teams.configured < c.biz_hours_teams.total ? ' (the rest are wall-clock only)' : ''}`,
  ];
  if (c.metrics_unavailable.length > 0) parts.push(`not available: ${c.metrics_unavailable.map((m) => `${m.metric} on ${m.platform}`).join(', ')}`);
  if (c.sources_failed.length > 0) parts.push(`sources failed: ${c.sources_failed.length}`);
  return `${parts.join('; ')}.`;
}

// ---- CSV ---------------------------------------------------------------------------------------------------------------

export const CSV_COLUMNS = ['run_date', 'window_start', 'window_end', 'config_sha256', 'platform', 'team', 'origin', 'metric', 'unit', 'clock', 'n', 'p50', 'p75', 'p90', 'mean', 'rate', 'suppressed', 'benchmark_source', 'benchmark_band'] as const;

const csvField = (v: string | number | boolean | undefined): string => {
  if (v === undefined) return '';
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** A flat file, one row per team x platform x origin x metric: `metrics_unavailable` rows are simply absent. */
export function toCsv(report: BaselineReport): string {
  const lines: string[] = [CSV_COLUMNS.join(',')];
  for (const t of report.teams) {
    for (const [key, c] of Object.entries(t.metrics)) {
      const m = /^(.*)_h_(wall|biz)$/.exec(key);
      const metric = m ? (m[1] as string) : key;
      const clock = m ? (m[2] as string) : 'none';
      const unit = m ? 'h' : unitOf(key);
      const bm = benchmarkFor(key);
      const band = 'band' in c ? c.band : undefined;
      const row = [
        report.run_date, report.window.start, report.window.end, report.config_sha256, t.platform, t.team, t.origin, metric, unit, clock, c.n,
        'p50' in c ? c.p50 : undefined, 'p75' in c ? c.p75 : undefined, 'p90' in c ? c.p90 : undefined, 'mean' in c ? c.mean : undefined,
        'rate' in c ? c.rate : 'count' in c ? c.count : undefined,
        'suppressed' in c ? true : false,
        bm?.source, band,
      ];
      lines.push(row.map(csvField).join(','));
    }
  }
  return `${lines.join('\n')}\n`;
}

const UNITS: Record<string, Unit> = {
  size_lines: 'lines', files_changed: 'files', review_rounds: 'rounds', no_comment_approval: 'rate', merged_without_human_approval: 'rate', acceptance_30d: 'rate', revert_30d: 'rate',
  human_comments_per_pr: 'comments', comments_per_100_lines: 'comments_per_100_lines', open_unreviewed_over_1bd: 'count', open_unreviewed_over_3bd: 'count',
};
const unitOf = (key: string): Unit => UNITS[key] ?? 'count';
