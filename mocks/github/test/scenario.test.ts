/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import { ScenarioError, parseScenario } from '../src/index.js';
import { defaultScenarioJson } from './helpers.js';

const clone = (): any => structuredClone(defaultScenarioJson());

function problems(mutate: (s: any) => void): string {
  const s = clone();
  mutate(s);
  try {
    parseScenario(s);
  } catch (e) {
    expect(e).toBeInstanceOf(ScenarioError);
    return (e as ScenarioError).problems.join('\n');
  }
  return '';
}

describe('scenario validation', () => {
  it('accepts the default scenario', () => {
    const s = parseScenario(defaultScenarioJson());
    expect(s.name).toBe('default');
    expect(s.repos.map((r) => r.name)).toEqual(['web-app', 'billing-api', 'jobs']);
  });

  it('accepts the ado section that the Azure DevOps mock reads from the same file', () => {
    expect(clone().ado).toBeDefined();
    expect(() => parseScenario(clone())).not.toThrow();
  });

  it('rejects unknown fields, so a typo in a scenario is loud', () => {
    expect(problems((s) => { s.repos[0].prs[0].titel = 'x'; })).toMatch(/titel/);
  });

  it('repeats a check by number, and needs {n} in its name to do so', () => {
    const withCheck = (check: Record<string, unknown>) => (s: any) => {
      s.repos[0].prs[0].checks = [check];
    };
    const base = { status: 'completed', conclusion: 'success' };
    expect(problems(withCheck({ ...base, name: 'ci/job-{n}', repeat: 120 }))).toBe('');
    expect(problems(withCheck({ ...base, name: 'ci/job', repeat: 120 }))).toContain('repeat needs {n} in the name');
    expect(problems(withCheck({ ...base, name: 'ci/job-{n}', repeat: 1 }))).not.toBe('');
  });

  it('rejects a token that does not look like a mock token', () => {
    expect(problems((s) => { s.tokens[0].value = 'ghp_' + 'a'.repeat(36); })).toMatch(/token/i);
    expect(problems((s) => { s.tokens[0].value = 'not-a-mock'; })).toMatch(/token/i);
  });

  it('rejects references to people, teams and orgs that do not exist', () => {
    expect(problems((s) => { s.repos[0].prs[0].author = 'ghost'; })).toMatch(/ghost/);
    expect(problems((s) => { s.repos[0].prs[0].requestedTeams = ['nope']; })).toMatch(/nope/);
    expect(problems((s) => { s.repos[0].org = 'other-org'; })).toMatch(/other-org/);
    expect(problems((s) => { s.tokens[0].login = 'ghost'; })).toMatch(/ghost/);
    expect(problems((s) => { s.orgs[0].teams[0].members.push('ghost'); })).toMatch(/ghost/);
  });

  it('rejects duplicate PR numbers and comment ids within a repo', () => {
    expect(problems((s) => { s.repos[0].prs[1].number = 101; })).toMatch(/101/);
    expect(problems((s) => { s.repos[0].prs[0].reviewComments[1].id = 7001; })).toMatch(/7001/);
  });

  it('rejects a reply to a comment that does not exist, and bad enums and dates', () => {
    expect(problems((s) => { s.repos[0].prs[0].reviewComments[1].replyTo = 1; })).toMatch(/replyTo/);
    expect(problems((s) => { s.repos[0].prs[0].reviews[0].state = 'LGTM'; })).toMatch(/state/);
    expect(problems((s) => { s.repos[0].prs[0].createdAt = 'yesterday'; })).toMatch(/createdAt/);
  });

  it('reports every problem, not just the first', () => {
    const text = problems((s) => { s.repos[0].prs[0].author = 'ghost'; s.tokens[0].login = 'ghost2'; });
    expect(text).toMatch(/ghost\b/);
    expect(text).toMatch(/ghost2/);
  });
});
