import { describe, expect, it } from 'vitest';
import { classifyOrigin, computeBaseline, CSV_COLUMNS, teamOf, toCsv, type BaselineConfig, type BaselineReport, type Calendar, type PrFacts } from '../index.js';

// The baseline (#147, docs/research/review-benchmarks.md section 4): facts in, team aggregates out. Fixed run date, no
// clock, no network. Hours below are exact because every instant is a multiple of the hour.

const H = 3_600_000;
const RUN_DATE = '2026-03-02'; // the window is 2025-12-02 .. 2026-03-02, ending at 00:00 UTC
const T0 = Date.parse('2026-02-10T10:00:00Z');

const pr = (over: Partial<PrFacts> = {}): PrFacts => ({
  platform: 'github', repo: 'acme/web', authorLogin: 'ada', authorIsBot: false, labels: [], headRef: 'feature/x', coAuthoredByAi: false,
  state: 'merged', draft: false, readyAt: T0, readyInferred: false, firstCommitAt: null,
  firstReviewAt: T0 + 2 * H, firstApprovalAt: T0 + 4 * H, mergedAt: T0 + 5 * H, closedAt: T0 + 5 * H,
  humanApprovals: 1, humanComments: 3, changedLines: 100, changedFiles: 4, reviewRounds: 1, revertedWithin30d: null, ...over,
});

/** A calendar where business time is half of wall time: easy to tell from wall-clock in an assertion. */
const halfTime: Calendar = { id: 'half', dayMs: 8 * H, businessMs: (a, b) => Math.max(0, b - a) / 2 };

const config: BaselineConfig = { teams: [{ team: 'Web', repos: ['acme/web'] }, { team: 'Data', repos: ['acme/'] }], minCell: 1 };
const run = (prs: PrFacts[], over: { config?: BaselineConfig; calendarFor?: (t: string) => Calendar | null; errors?: number } = {}): BaselineReport =>
  computeBaseline({
    facts: { prs, errors: Array.from({ length: over.errors ?? 0 }, () => ({ reason: 'timeout' })), sourcesFailed: [] },
    sourceId: 'test', config: over.config ?? config, runDate: RUN_DATE, calendarFor: over.calendarFor ?? (() => halfTime), toolVersion: '0.0.0',
  });
const entry = (r: BaselineReport, team: string, origin: string, platform = 'github') => r.teams.find((t) => t.team === team && t.origin === origin && t.platform === platform);
const cell = (r: BaselineReport, team: string, origin: string, key: string): Record<string, unknown> | undefined => entry(r, team, origin)?.metrics[key] as Record<string, unknown> | undefined;

describe('who wrote it, and which team owns it', () => {
  it('classifies origin: dependency bots, agents (list, branch prefix, label), other bots, AI-assisted, human, unknown', () => {
    const o = (p: Partial<PrFacts>, c = {}) => classifyOrigin({ authorLogin: 'ada', authorIsBot: false, labels: [], headRef: 'feature/x', coAuthoredByAi: false, ...p }, c);
    expect(o({ authorLogin: 'dependabot[bot]', authorIsBot: true })).toBe('dependency_bot');
    expect(o({ authorLogin: 'renovate', authorIsBot: true })).toBe('dependency_bot');
    expect(o({ authorLogin: 'build-agent[bot]', authorIsBot: true }, { agentLogins: ['Build-Agent'] })).toBe('agent');
    expect(o({ headRef: 'copilot/fix-1' })).toBe('agent');
    expect(o({ labels: ['agent-authored'] })).toBe('agent');
    expect(o({ authorLogin: 'release-bot[bot]', authorIsBot: true })).toBe('other_bot');
    expect(o({ coAuthoredByAi: true })).toBe('ai_assisted');
    expect(o({})).toBe('human');
    expect(o({ authorLogin: '' })).toBe('unknown');
  });

  it('maps a repo to the first team that lists it, by exact id or `org/` prefix, else the default team', () => {
    expect(teamOf('acme/web', config)).toBe('Web');
    expect(teamOf('acme/jobs', config)).toBe('Data');
    expect(teamOf('other/x', config)).toBe('Unassigned');
    expect(teamOf('other/x', { ...config, defaultTeam: 'Everyone else' })).toBe('Everyone else');
  });
});

describe('durations, wall-clock and business time', () => {
  const prs = [1, 2, 3, 4].map((h) => pr({ firstReviewAt: T0 + h * H, firstApprovalAt: T0 + (h + 1) * H, mergedAt: T0 + (h + 3) * H }));

  it('computes pickup, review, approve, merge and time to merge with nearest-rank p50, p75, p90, and the mean', () => {
    const r = run(prs);
    expect(cell(r, 'Web', 'human', 'pickup_h_wall')).toMatchObject({ n: 4, p50: 2, p75: 3, p90: 4, mean: 2.5 });
    expect(cell(r, 'Web', 'human', 'review_h_wall')).toMatchObject({ n: 4, p50: 3, p75: 3, p90: 3 }); // first review -> merge is always 3 h here
    expect(cell(r, 'Web', 'human', 'approve_h_wall')).toMatchObject({ n: 4, p50: 1 });
    expect(cell(r, 'Web', 'human', 'merge_h_wall')).toMatchObject({ n: 4, p50: 2 });
    expect(cell(r, 'Web', 'human', 'time_to_merge_h_wall')).toMatchObject({ n: 4, p50: 5, p75: 6, p90: 7 });
  });

  it('reports business time beside wall-clock from the team calendar, and wall-clock only when there is none', () => {
    const withCal = run(prs);
    expect(cell(withCal, 'Web', 'human', 'pickup_h_biz')).toMatchObject({ n: 4, p50: 1, p75: 1.5 });
    expect(withCal.coverage.biz_hours_configured).toBe(true);
    const without = run(prs, { calendarFor: () => null });
    expect(entry(without, 'Web', 'human')?.metrics['pickup_h_biz']).toBeUndefined();
    expect(cell(without, 'Web', 'human', 'pickup_h_wall')).toMatchObject({ p50: 2 });
    expect(without.coverage).toMatchObject({ biz_hours_configured: false, biz_hours_teams: { configured: 0, total: 1 } });
    expect(without.coverage_line).toContain('business hours: configured for 0 of 1 teams (the rest are wall-clock only)');
  });

  it('uses each team’s own calendar', () => {
    const r = run([pr(), pr({ repo: 'acme/jobs' })], { calendarFor: (t) => (t === 'Web' ? halfTime : null) });
    expect(cell(r, 'Web', 'human', 'pickup_h_biz')).toBeDefined();
    expect(entry(r, 'Data', 'human')?.metrics['pickup_h_biz']).toBeUndefined();
    expect(r.coverage.biz_hours_teams).toEqual({ configured: 1, total: 2 });
  });

  it('does not count a PR that nobody reviewed in pickup, and clamps a review that predates ready to zero', () => {
    const r = run([pr({ firstReviewAt: null, firstApprovalAt: null, humanApprovals: 0, state: 'open', mergedAt: null }), pr({ firstReviewAt: T0 - H })]);
    expect(cell(r, 'Web', 'human', 'pickup_h_wall')).toMatchObject({ n: 1, p50: 0 });
  });

  it('measures PR cycle from the first commit when the source has it', () => {
    const r = run([pr({ firstCommitAt: T0 - 10 * H })]);
    expect(cell(r, 'Web', 'human', 'pr_cycle_h_wall')).toMatchObject({ n: 1, p50: 15 });
    expect(cell(run([pr()]), 'Web', 'human', 'pr_cycle_h_wall')).toMatchObject({ n: 0 });
  });
});

describe('size, depth and rates', () => {
  it('reports size, files and review rounds', () => {
    const r = run([pr({ changedLines: 50, changedFiles: 2, reviewRounds: 0 }), pr({ changedLines: 150, changedFiles: 6, reviewRounds: 2 })]);
    expect(cell(r, 'Web', 'human', 'size_lines')).toMatchObject({ n: 2, p50: 50, p75: 150, mean: 100 });
    expect(cell(r, 'Web', 'human', 'files_changed')).toMatchObject({ p50: 2, p75: 6 });
    expect(cell(r, 'Web', 'human', 'review_rounds')).toMatchObject({ p50: 0, p75: 2 });
  });

  it('computes no-comment approvals, merged-without-human-approval, acceptance and reverts as rates', () => {
    const r = run([
      pr({ humanComments: 0 }), pr({ humanComments: 5 }), pr({ humanApprovals: 0, humanComments: 0, firstApprovalAt: null }),
      pr({ state: 'abandoned', mergedAt: null }),
      pr({ revertedWithin30d: true }), pr({ revertedWithin30d: false }),
    ]);
    expect(cell(r, 'Web', 'human', 'no_comment_approval')).toEqual({ n: 4, rate: 0.25 }); // merged with an approval: 4, one with no comment
    expect(cell(r, 'Web', 'human', 'merged_without_human_approval')).toEqual({ n: 5, rate: 0.2 });
    expect(cell(r, 'Web', 'human', 'acceptance_30d')).toEqual({ n: 6, rate: 0.8333 });
    expect(cell(r, 'Web', 'human', 'revert_30d')).toEqual({ n: 2, rate: 0.5 });
  });

  it('reports comments per PR and per 100 changed lines', () => {
    const r = run([pr({ humanComments: 2, changedLines: 100 }), pr({ humanComments: 8, changedLines: 200 })]);
    expect(cell(r, 'Web', 'human', 'human_comments_per_pr')).toMatchObject({ n: 2, p50: 2, mean: 5 });
    expect(cell(r, 'Web', 'human', 'comments_per_100_lines')).toMatchObject({ n: 2, p50: 2, p75: 4, mean: 3 });
  });

  it('places the p75 in the published band (wall-clock pickup and review, size)', () => {
    const slow = [20, 21, 22, 23].map((h) => pr({ firstReviewAt: T0 + h * H, firstApprovalAt: T0 + (h + 1) * H, mergedAt: T0 + (h + 2) * H, changedLines: 90 }));
    const r = run(slow);
    expect(cell(r, 'Web', 'human', 'pickup_h_wall')).toMatchObject({ p75: 22, band: 'needs_focus' });
    expect(cell(r, 'Web', 'human', 'size_lines')).toMatchObject({ band: 'elite' });
    expect(cell(r, 'Web', 'human', 'pickup_h_biz')?.['band']).toBeUndefined(); // the bands are wall-clock
  });
});

describe('who is in, who is out, and what is said about it', () => {
  it('keeps abandoned PRs out of the time metrics but in the acceptance rate, and counts them', () => {
    const r = run([pr(), pr({ state: 'abandoned', mergedAt: null, firstReviewAt: T0 + 1 * H })]);
    expect(cell(r, 'Web', 'human', 'pickup_h_wall')).toMatchObject({ n: 1 });
    expect(cell(r, 'Web', 'human', 'acceptance_30d')).toEqual({ n: 2, rate: 0.5 });
    expect(r.coverage.excluded.abandoned).toBe(1);
  });

  it('reports dependency bots as their own origin and leaves them out of the team figure (`all`)', () => {
    const r = run([pr(), pr({ authorLogin: 'dependabot[bot]', authorIsBot: true, firstReviewAt: T0 + 40 * H })]);
    expect(cell(r, 'Web', 'dependency_bot', 'pickup_h_wall')).toMatchObject({ n: 1, p50: 40 });
    expect(cell(r, 'Web', 'all', 'pickup_h_wall')).toMatchObject({ n: 1, p50: 2 });
    expect(r.coverage.excluded.dependency_bot).toBe(1);
  });

  it('splits by platform and origin, and `all` covers the others', () => {
    const r = run([pr(), pr({ headRef: 'copilot/x' }), pr({ platform: 'ado', repo: 'acme/web' })]);
    expect(r.teams.map((t) => `${t.team}/${t.platform}/${t.origin}`)).toEqual(['Web/ado/all', 'Web/ado/human', 'Web/github/agent', 'Web/github/all', 'Web/github/human']);
    expect(entry(r, 'Web', 'all')?.prs).toBe(2);
  });

  it('leaves out drafts and mass changes (counted), and PRs outside the 90 days', () => {
    const r = run([pr(), pr({ draft: true }), pr({ changedLines: 5001 }), pr({ readyAt: Date.parse('2025-11-01T00:00:00Z') }), pr({ readyAt: Date.parse('2026-03-02T00:00:00Z') })]);
    expect(r.window).toEqual({ start: '2025-12-02', end: '2026-03-02', days: 90 });
    expect(r.coverage).toMatchObject({ prs_seen: 3, prs_measured: 1, excluded: { draft: 1, mass_change: 1 } });
  });

  it('counts open PRs still unreviewed after one and three business days, including ones from before the window', () => {
    const end = Date.parse('2026-03-02T00:00:00Z');
    const waiting = (ageH: number, over: Partial<PrFacts> = {}) => pr({ state: 'open', mergedAt: null, firstReviewAt: null, firstApprovalAt: null, humanApprovals: 0, readyAt: end - ageH * H, ...over });
    const r = run([waiting(10), waiting(40), waiting(100), waiting(24 * 120), waiting(100, { firstReviewAt: end - 99 * H })]);
    // The calendar counts half of wall time, a business day is 8 h: >= 8 h of business time is 16 h wall, 3 days is 48 h wall.
    expect(cell(r, 'Web', 'human', 'open_unreviewed_over_1bd')).toEqual({ n: 5, count: 3 });
    expect(cell(r, 'Web', 'human', 'open_unreviewed_over_3bd')).toEqual({ n: 5, count: 2 });
    const wall = run([waiting(10), waiting(30), waiting(80)], { calendarFor: () => null });
    expect(cell(wall, 'Web', 'human', 'open_unreviewed_over_1bd')).toEqual({ n: 3, count: 2 });
    expect(cell(wall, 'Web', 'human', 'open_unreviewed_over_3bd')).toEqual({ n: 3, count: 1 });
  });

  it('suppresses any cell with fewer than the minimum PRs (default 10), keeping only n', () => {
    const few = run([pr(), pr()], { config: { teams: config.teams } });
    expect(cell(few, 'Web', 'human', 'pickup_h_wall')).toEqual({ n: 2, suppressed: true });
    const enough = run(Array.from({ length: 10 }, () => pr()), { config: { teams: config.teams } });
    expect(cell(enough, 'Web', 'human', 'pickup_h_wall')).toMatchObject({ n: 10, p50: 2 });
    expect(JSON.stringify(few)).not.toContain('"p50":2,"p75":2'); // no figure leaks from a suppressed cell
  });

  it('writes a coverage line with what was measured, left out and unavailable', () => {
    const r = run([pr(), pr({ platform: 'ado', changedLines: null, readyInferred: true }), pr({ draft: true })], { errors: 2 });
    expect(r.coverage_line).toBe(
      'Coverage: 2 of 5 PRs measured (40%) across 1 team / 2 platforms; excluded 0 dependency-bot, 0 mass-change, 2 API errors, 1 draft, 0 abandoned from time metrics; ' +
        'draft ready time inferred for 1 ADO PRs; origin unknown 0%; business hours: configured for 1 of 1 teams; not available: size_lines on ado, pr_cycle on ado, revert_30d on ado, pr_cycle on github, revert_30d on github.',
    );
    expect(r.coverage.draft_ready_time_inferred).toBe(1);
  });
});

describe('the files', () => {
  const report = run([pr(), pr({ headRef: 'copilot/x', authorLogin: 'copilot-agent[bot]', authorIsBot: true })]);

  it('is the schema in the benchmarks doc, with the coverage line and the published bands', () => {
    expect(report).toMatchObject({ schema: 'prdash-baseline/1', kind: 'review-baseline', run_date: '2026-03-02', tool_version: '0.0.0', source: 'test' });
    expect(report.config_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(report.benchmarks.find((b) => b.metric === 'pickup_h_wall')).toEqual({ metric: 'pickup_h_wall', stat: 'p75', elite: '<1', good: '1-4', fair: '5-16', needs_focus: '>16', source: 'LinearB 2026' });
  });

  it('is the same for the same inputs, and the config hash changes with the config or a calendar', () => {
    expect(run([pr()]).config_sha256).toBe(run([pr()]).config_sha256);
    expect(run([pr()], { config: { ...config, minCell: 2 } }).config_sha256).not.toBe(run([pr()]).config_sha256);
    expect(run([pr()], { calendarFor: () => null }).config_sha256).not.toBe(run([pr()]).config_sha256);
    expect(run([pr(), pr()]).config_sha256).toBe(run([pr()]).config_sha256); // the data is not part of the config
  });

  it('writes a flat CSV with the documented columns, one row per team, platform, origin and metric', () => {
    const lines = toCsv(report).trimEnd().split('\n');
    expect(lines[0]).toBe('run_date,window_start,window_end,config_sha256,platform,team,origin,metric,unit,clock,n,p50,p75,p90,mean,rate,suppressed,benchmark_source,benchmark_band');
    expect(CSV_COLUMNS).toHaveLength(19);
    const pickup = lines.filter((l) => l.includes(',Web,human,pickup,h,wall,'));
    expect(pickup).toEqual([`2026-03-02,2025-12-02,2026-03-02,${report.config_sha256},github,Web,human,pickup,h,wall,1,2,2,2,2,,false,LinearB 2026,good`]);
    expect(lines.some((l) => l.includes(',Web,human,pickup,h,biz,1,1,1,1,1,,false,,'))).toBe(true);
    expect(lines.some((l) => l.includes(',Web,human,merged_without_human_approval,rate,none,1,,,,,0,false,,'))).toBe(true);
    expect(lines.every((l) => l.split(',').length === 19)).toBe(true);
  });

  it('holds no login, repo, branch or path: only team labels, values and counts', () => {
    const text = JSON.stringify(report) + toCsv(report);
    for (const secret of ['ada', 'copilot-agent', 'acme/web', 'feature/x', 'copilot/x']) expect(text, secret).not.toContain(secret);
  });
});
