import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { computeBaseline, createScenarioFactsSource, type PrFacts } from '../index.js';

// The mock scenario as a source of review facts (#147: proven against the mocks). The scenario is read in place; the dates
// are fixed in the file, so every figure here is exact.

const scenario = JSON.parse(readFileSync(new URL('../../../../../mocks/scenarios/default.json', import.meta.url), 'utf8')) as unknown;
const loadAll = async (): Promise<PrFacts[]> => (await createScenarioFactsSource(scenario).load({ start: 0, end: Date.parse('2026-03-02T00:00:00Z') })).prs;
const find = async (repo: string, readyAt: string): Promise<PrFacts> => {
  const found = (await loadAll()).find((p) => p.repo === repo && p.readyAt === Date.parse(readyAt));
  if (!found) throw new Error(`no PR in ${repo} at ${readyAt}`);
  return found;
};
const T = Date.parse;

describe('GitHub pull requests from the scenario', () => {
  it('finds the first human review (an inline comment counts), the changes requested, the human comments and the size', async () => {
    const pr = await find('contoso/web-app', '2026-02-24T09:12:00Z'); // saved filters
    expect(pr).toMatchObject({ platform: 'github', state: 'open', draft: false, authorIsBot: false, humanApprovals: 0, reviewRounds: 1 });
    expect(pr.firstReviewAt).toBe(T('2026-02-27T14:03:00Z')); // priya's inline comment, a minute before her review
    expect(pr.firstApprovalAt).toBeNull();
    expect(pr.humanComments).toBe(2 + 1 + 1); // two inline comments from the reviewer (the author's reply is not counted), one conversation comment, one review body
    expect(pr.changedLines).toBe(64 + 31 + 8 + 22 + 3 + 1);
    expect(pr.changedFiles).toBe(4);
  });

  it('reads a merged PR (the mock closes it with closedAt), an approval, and no review at all', async () => {
    const merged = await find('contoso/billing-api', '2026-02-10T10:00:00Z');
    expect(merged).toMatchObject({ state: 'merged', humanApprovals: 1, mergedAt: T('2026-02-12T12:00:00Z') });
    expect(merged.firstApprovalAt).toBe(T('2026-02-11T16:00:00Z'));
    expect((await find('contoso/jobs', '2026-02-27T08:00:00Z')).firstReviewAt).toBeNull();
  });

  it('recognises a draft, a bot author, and leaves lockfiles out of the size', async () => {
    expect((await find('contoso/web-app', '2026-03-01T13:00:00Z')).draft).toBe(true);
    const bot = await find('contoso/web-app', '2026-03-02T06:00:00Z');
    expect(bot).toMatchObject({ authorIsBot: true, labels: ['dependencies', 'agent-authored'], changedLines: 26, changedFiles: 2 }); // package.json and the new install script; the lockfile is left out
  });
});

describe('Azure DevOps pull requests from the scenario', () => {
  it('takes review activity from comments and vote records (a system "voted" message is a vote by its author)', async () => {
    const pr = await find('contoso/Billing Platform/billing-api', '2026-02-20T10:00:00Z');
    expect(pr).toMatchObject({ platform: 'ado', state: 'open', humanApprovals: 0, changedLines: null, readyInferred: false });
    expect(pr.firstReviewAt).toBe(T('2026-02-26T15:18:00Z')); // jun's question; his -5 vote follows at 15:20
    expect(pr.reviewRounds).toBe(1); // a push after reviewers asked for changes
    expect(pr.humanComments).toBe(3); // jun's question and two from priya; the author's reply and the system vote message do not count
  });

  it('reads completed, abandoned and draft states, and a service identity as a bot', async () => {
    const all = await loadAll();
    const ado = all.filter((p) => p.platform === 'ado');
    expect(ado.find((p) => p.mergedAt === T('2026-02-12T12:00:00Z'))?.state).toBe('merged');
    expect(ado.filter((p) => p.state === 'abandoned')).toHaveLength(1);
    expect(ado.filter((p) => p.draft)).toHaveLength(1);
    expect(ado.find((p) => p.authorLogin === 'autofix-agent')?.authorIsBot).toBe(true);
  });
});

describe('the whole scenario as a baseline', () => {
  it('measures what it can and says what it cannot', async () => {
    const report = computeBaseline({
      facts: await createScenarioFactsSource(scenario).load({ start: 0, end: 0 }), sourceId: 'mock-scenario', runDate: '2026-03-03', toolVersion: '0.0.0', calendarFor: () => null,
      config: { teams: [{ team: 'Web', repos: ['contoso/web-app'] }, { team: 'Billing', repos: ['contoso/billing-api', 'contoso/Billing Platform/'] }], defaultTeam: 'Other', minCell: 1, agentLogins: ['autofix-agent'] },
    });
    expect(report.coverage).toMatchObject({ prs_seen: 14, prs_measured: 12, excluded: { draft: 2, abandoned: 1 } });
    expect(report.coverage.metrics_unavailable).toContainEqual({ platform: 'ado', metric: 'size_lines' });
    expect([...new Set(report.teams.map((t) => t.team))]).toEqual(['Billing', 'Other', 'Web']);
    const agents = report.teams.filter((t) => t.origin === 'agent');
    expect(agents.map((t) => `${t.team}/${t.platform}`)).toEqual(['Billing/ado', 'Web/github']);
  });
});
