/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import { ScenarioError, parseAdoScenario } from '../src/index.js';
import { defaultScenarioJson } from './helpers.js';

function problems(mutate: (s: any) => void): string {
  const s = defaultScenarioJson();
  mutate(s);
  try {
    parseAdoScenario(s);
  } catch (e) {
    expect(e).toBeInstanceOf(ScenarioError);
    return (e as ScenarioError).problems.join('\n');
  }
  return '';
}

const billing = (s: any) => s.ado.projects[0].repos[0];

describe('ADO scenario validation', () => {
  it('refuses a thread on an iteration the PR does not have, and an unknown status state', () => {
    expect(problems((s) => (billing(s).prs[0].threads[0].iteration = 9))).toMatch(/iteration 9 does not exist/);
    expect(problems((s) => (billing(s).prs[0].statuses = [{ name: 'x', state: 'green' }]))).not.toBe('');
  });

  it('accepts the default scenario, which also seeds GitHub', () => {
    const s = parseAdoScenario(defaultScenarioJson());
    expect(s.ado.org).toBe('contoso');
    expect(s.ado.projects[0]?.repos.map((r) => r.name)).toEqual(['billing-api', 'jobs']);
  });

  it('needs an ado section', () => {
    expect(problems((s) => { delete s.ado; })).toMatch(/ado/);
  });

  it('rejects unknown fields, so a typo is loud', () => {
    expect(problems((s) => { billing(s).prs[0].titel = 'x'; })).toMatch(/titel/);
  });

  it('rejects a token that does not look like a mock token', () => {
    expect(problems((s) => { s.ado.tokens[0].value = 'a'.repeat(52); })).toMatch(/token/i);
  });

  it('rejects dangling references and duplicates', () => {
    expect(problems((s) => { billing(s).prs[0].createdBy = 'ghost'; })).toMatch(/ghost/);
    expect(problems((s) => { billing(s).prs[0].reviewers[0].identity = 'Nobody'; })).toMatch(/Nobody/);
    expect(problems((s) => { s.ado.tokens[0].identity = 'ghost'; })).toMatch(/ghost/);
    expect(problems((s) => { s.ado.projects[0].teams[0].members.push('ghost'); })).toMatch(/ghost/);
    expect(problems((s) => { s.ado.projects[0].policies[0].repo = 'nope'; })).toMatch(/nope/);
    expect(problems((s) => { s.ado.projects[0].policies[1].requiredReviewers = ['ghost']; })).toMatch(/ghost/);
    expect(problems((s) => { billing(s).prs[0].policyEvaluations[0].policyId = 99; })).toMatch(/99/);
    expect(problems((s) => { s.ado.projects[0].repos[1].prs[0].id = 2001; })).toMatch(/2001/);
    expect(problems((s) => { s.ado.projects[0].policies[1].id = 1; })).toMatch(/duplicate policy id 1/);
    expect(problems((s) => { billing(s).prs[0].threads[0].comments[1].parentCommentId = 42; })).toMatch(/parentCommentId 42/);
  });

  it('rejects bad enums, dates and a completed PR with no closed date', () => {
    expect(problems((s) => { billing(s).prs[0].reviewers[0].vote = 7; })).toMatch(/vote/);
    expect(problems((s) => { billing(s).prs[0].creationDate = 'yesterday'; })).toMatch(/creationDate/);
    expect(problems((s) => { delete billing(s).prs[3].closedDate; })).toMatch(/closedDate/);
  });

  it('reports every problem at once', () => {
    const text = problems((s) => { billing(s).prs[0].createdBy = 'ghost1'; s.ado.tokens[0].identity = 'ghost2'; });
    expect(text).toMatch(/ghost1/);
    expect(text).toMatch(/ghost2/);
  });
});
