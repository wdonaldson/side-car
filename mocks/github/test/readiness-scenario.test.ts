/* eslint-disable @typescript-eslint/no-explicit-any */
import { loadScenario } from '@prdash/mock-shared';
import { afterEach, describe, expect, it } from 'vitest';
import { AUTH, start } from './helpers.js';

const open: { close(): Promise<void> }[] = [];
afterEach(async () => {
  while (open.length > 0) await open.pop()?.close();
});

const STATE = `query M($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) { pullRequest(number: $number) {
    headRefOid reviewDecision mergeStateStatus mergeable autoMergeRequest { mergeMethod }
    commits(last: 1) { nodes { commit { oid statusCheckRollup { state contexts(first: 50) { totalCount nodes { __typename ... on CheckRun { name status conclusion isRequired(pullRequestNumber: $number) } ... on StatusContext { context state isRequired(pullRequestNumber: $number) } } } } } } }
  } }
}`;

async function stateOf(mock: Awaited<ReturnType<typeof start>>['mock'], repo: string, number: number) {
  const [owner, name] = repo.split('/');
  const res = await mock.app.inject({ method: 'POST', url: '/graphql', headers: AUTH, payload: { query: STATE, variables: { owner, name, number } } });
  const body = res.json() as { data?: { repository: { pullRequest: any } }; errors?: unknown };
  expect(body.errors, `${repo}#${number}`).toBeUndefined();
  return body.data?.repository.pullRequest;
}

// F05 T001: the readiness scenario's GitHub half. Each PR carries the merge state GitHub would show; the readiness tests and the e2e
// fixtures compare to these (mocks/scenarios/readiness.expected.json lists them with the case each one stands for).
describe('the readiness scenario, GitHub', () => {
  it('shows the merge state each case stands for', async () => {
    const { mock } = await start({ scenario: loadScenario('readiness') });
    open.push(mock);
    const expected = (await import('../../scenarios/readiness.expected.json', { with: { type: 'json' } })).default as { github: Record<string, { reviewDecision: string | null; mergeStateStatus: string; section: string }> };
    for (const [key, want] of Object.entries(expected.github)) {
      const [repo, number] = key.split('#') as [string, string];
      const got = await stateOf(mock, repo, Number(number));
      expect({ reviewDecision: got.reviewDecision, mergeStateStatus: got.mergeStateStatus }, key).toEqual({ reviewDecision: want.reviewDecision, mergeStateStatus: want.mergeStateStatus });
    }
  });

  it('flags a check as required from the protection or ruleset on the base branch, also when REST hides the protection', async () => {
    const { mock } = await start({ scenario: loadScenario('readiness') });
    open.push(mock);
    const hidden = await mock.app.inject({ method: 'GET', url: '/repos/contoso/rd-hidden-bare/branches/main/protection', headers: AUTH });
    expect(hidden.statusCode).toBe(403);
    const pr = await stateOf(mock, 'contoso/rd-hidden-bare', 1);
    const nodes = pr.commits.nodes[0].commit.statusCheckRollup.contexts.nodes as { name: string; isRequired: boolean }[];
    expect(nodes.map((n) => [n.name, n.isRequired])).toEqual([['ci/build', true], ['ci/lint', true]]);
    const open4 = await stateOf(mock, 'contoso/rd-classic', 4);
    expect((open4.commits.nodes[0].commit.statusCheckRollup.contexts.nodes as { name: string; isRequired: boolean }[]).map((n) => [n.name, n.isRequired])).toEqual([['ci/build', true], ['ci/lint', true], ['ci/e2e', false]]);
  });

  it('answers a PR with no checks with no rollup, a conflict as CONFLICTING, and an unworked-out merge as UNKNOWN', async () => {
    const { mock } = await start({ scenario: loadScenario('readiness') });
    open.push(mock);
    expect((await stateOf(mock, 'contoso/rd-norules', 1)).commits.nodes[0].commit.statusCheckRollup).toBeNull();
    expect((await stateOf(mock, 'contoso/rd-classic', 8)).mergeable).toBe('CONFLICTING');
    const pending = await stateOf(mock, 'contoso/rd-classic', 9);
    expect(pending.mergeable).toBe('UNKNOWN');
    expect(pending.mergeStateStatus).toBe('UNKNOWN');
    const rest = await mock.app.inject({ method: 'GET', url: '/repos/contoso/rd-classic/pulls/9', headers: AUTH });
    expect((rest.json() as { mergeable: unknown }).mergeable).toBeNull();
  });

  it('counts an approval on an older commit only when the rules do not dismiss stale approvals', async () => {
    const { mock } = await start({ scenario: loadScenario('readiness') });
    open.push(mock);
    expect((await stateOf(mock, 'contoso/rd-stale', 1)).reviewDecision).toBe('REVIEW_REQUIRED');
    expect((await stateOf(mock, 'contoso/rd-stale-off', 1)).reviewDecision).toBe('APPROVED');
    const protection = await mock.app.inject({ method: 'GET', url: '/repos/contoso/rd-stale/branches/main/protection', headers: AUTH });
    const body = protection.json() as { required_status_checks: { strict: boolean }; required_pull_request_reviews: { dismiss_stale_reviews: boolean } };
    expect([body.required_status_checks.strict, body.required_pull_request_reviews.dismiss_stale_reviews]).toEqual([true, true]);
  });

  it('says whether auto-merge is on', async () => {
    const { mock } = await start({ scenario: loadScenario('readiness') });
    open.push(mock);
    expect((await stateOf(mock, 'contoso/rd-classic', 23)).autoMergeRequest).toMatchObject({ mergeMethod: 'SQUASH' });
    expect((await stateOf(mock, 'contoso/rd-classic', 1)).autoMergeRequest).toBeNull();
  });

  it('refuses a merge-state query github.com would refuse', async () => {
    const { mock } = await start({ scenario: loadScenario('readiness') });
    open.push(mock);
    const res = await mock.app.inject({ method: 'POST', url: '/graphql', headers: AUTH, payload: { query: '{ repository(owner: "contoso", name: "rd-classic") { pullRequest(number: 1) { mergeStateStatus { x } } } }' } });
    expect((res.json() as { errors?: unknown[] }).errors?.length).toBeGreaterThan(0);
  });
});

// F05 T022: a head commit with more checks than one page. The rollup pages with `first` and `after`, in a stable order, and names every check once.
describe('the readiness scenario, a long rollup', () => {
  const PAGE = `query P($owner: String!, $name: String!, $number: Int!, $after: String) {
    repository(owner: $owner, name: $name) { pullRequest(number: $number) { commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100, after: $after) {
      totalCount pageInfo { hasNextPage endCursor } nodes { __typename ... on CheckRun { name isRequired(pullRequestNumber: $number) } }
    } } } } } } }
  }`;

  it('gives a hundred checks, then the rest after the cursor, each name once, with the required flag on the page it is on', async () => {
    const { mock } = await start({ scenario: loadScenario('readiness') });
    open.push(mock);
    const ask = async (after: string | null) => {
      const res = await mock.app.inject({ method: 'POST', url: '/graphql', headers: AUTH, payload: { query: PAGE, variables: { owner: 'contoso', name: 'rd-many', number: 1, after } } });
      const body = res.json() as { data?: any; errors?: unknown };
      expect(body.errors).toBeUndefined();
      return body.data.repository.pullRequest.commits.nodes[0].commit.statusCheckRollup.contexts;
    };
    const first = await ask(null);
    expect([first.totalCount, first.nodes.length, first.pageInfo.hasNextPage]).toEqual([120, 100, true]);
    const second = await ask(first.pageInfo.endCursor);
    expect([second.nodes.length, second.pageInfo.hasNextPage]).toEqual([20, false]);
    const names = [...first.nodes, ...second.nodes].map((n: any) => n.name);
    expect(new Set(names).size).toBe(120);
    const flagged = (page: any) => page.nodes.filter((n: any) => n.isRequired).map((n: any) => n.name);
    expect(flagged(first)).toEqual(['ci/job-001']);
    expect(flagged(second)).toEqual(['ci/job-110']);
  });
});
