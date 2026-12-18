/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import { defaultScenarioJson, start, AUTH } from './helpers.js';

// F01 T010, mock first (ADR-0022): what a connector needs to read a PR's whole state: the search qualifiers for involvement and
// change hints, commit statuses, branch protection and rulesets, and the GraphQL fields for closing issues, force pushes and
// rate cost, beside the review threads the mock already served.

const SHA_A = 'a'.repeat(40);
const scenario = (): any => {
  const s = defaultScenarioJson() as any;
  const web = s.repos.find((r: any) => r.name === 'web-app');
  web.branchProtection = { requiredChecks: ['build', 'lint'], requiredApprovals: 2, threadResolution: true };
  web.rulesets = [{ name: 'main rules', requiredChecks: ['security'], requiredApprovals: 1 }];
  const pr = web.prs.find((p: any) => p.number === 101);
  pr.statuses = [{ context: 'ci/legacy', state: 'error', targetUrl: 'https://ci.example.test/1', createdAt: '2026-03-01T10:00:00Z' }];
  pr.linkedIssues = [{ number: 9, title: 'Filters reset', labels: ['bug'] }];
  pr.forcePushes = [{ sha: SHA_A, at: '2026-02-28T09:00:00Z' }];
  pr.reviews[0].commitSha = SHA_A;
  pr.issueComments[0].body = 'cc @priya-raman for the filter change';
  return s;
};
const q = (s: string): string => `/search/issues?q=${encodeURIComponent(s)}`;
const numbers = async (get: any, query: string): Promise<string[]> =>
  (await get(q(query))).json().items.map((i: any) => `${i.repository_url.split('/repos/')[1]}#${i.number}`).sort();

describe('search/issues for pull requests', () => {
  it('finds review requests, team requests, authored PRs, mentions and involvement for @me', async () => {
    const { get } = await start({ scenario: scenario() });
    expect(await numbers(get, 'is:pr is:open review-requested:@me')).toEqual(['contoso/web-app#101']);
    expect(await numbers(get, 'is:pr is:open team-review-requested:contoso/web')).toEqual(['contoso/web-app#101']);
    expect(await numbers(get, 'is:pr is:open team-review-requested:contoso/data')).toEqual(['contoso/jobs#12']);
    expect(await numbers(get, 'is:pr is:open author:sofia-alvarez')).toEqual(['contoso/web-app#101', 'contoso/web-app#102']);
    expect(await numbers(get, 'is:pr is:open mentions:@me')).toEqual(['contoso/web-app#101']);
    expect(await numbers(get, 'is:pr is:open involves:@me')).toEqual(['contoso/web-app#101']);
  });

  it('narrows by repo and org, with several scopes joined', async () => {
    const { get } = await start({ scenario: scenario() });
    expect(await numbers(get, 'is:pr is:open author:tomas-berg repo:contoso/billing-api')).toEqual(['contoso/billing-api#57']);
    expect(await numbers(get, 'is:pr is:open author:tomas-berg repo:contoso/jobs repo:contoso/billing-api')).toEqual(['contoso/billing-api#57']);
    expect((await numbers(get, 'is:pr org:contoso')).length).toBe(7);
    expect(await numbers(get, 'is:pr org:elsewhere')).toEqual([]);
  });

  it('filters by update time and state, orders by update time, and pages', async () => {
    const { get } = await start({ scenario: scenario() });
    expect(await numbers(get, 'is:pr updated:>=2026-03-01T16:00:00Z')).toEqual(['contoso/web-app#101', 'contoso/web-app#103']);
    expect(await numbers(get, 'is:pr is:closed')).toEqual(['contoso/billing-api#58']);
    const asc = (await get(`${q('is:pr org:contoso')}&sort=updated&order=asc&per_page=2`)).json<any>();
    expect(asc.total_count).toBe(7);
    expect(asc.items.map((i: any) => i.number)).toEqual([58, 12]);
    expect(String(asc ? (await get(`${q('is:pr org:contoso')}&per_page=2`)).headers['link'] : '')).toContain('rel="next"');
    expect(asc.items[0].pull_request.url).toMatch(/\/pulls\/58$/);
  });

  it('answers 422 for a qualifier it does not know, so a connector that invents one fails', async () => {
    const { get } = await start({ scenario: scenario() });
    const res = await get(q('is:pr frobnicate:yes'));
    expect(res.status).toBe(422);
    expect(res.json<any>().errors[0].message).toMatch(/frobnicate/);
  });

  it('lists the viewer teams', async () => {
    const { get } = await start({ scenario: scenario() });
    expect((await get('/user/teams')).json<any[]>().map((t) => `${t.organization.login}/${t.slug}`).sort()).toEqual(['contoso/web']);
  });
});

describe('what a PR requires and what ran on it', () => {
  it('shows branch protection to a repo admin, 404 on an unprotected branch and 403 when hidden', async () => {
    const { get } = await start({ scenario: scenario() });
    const p = (await get('/repos/contoso/web-app/branches/main/protection')).json<any>();
    expect(p.required_status_checks.contexts).toEqual(['build', 'lint']);
    expect(p.required_pull_request_reviews.required_approving_review_count).toBe(2);
    expect(p.required_conversation_resolution.enabled).toBe(true);
    expect((await get('/repos/contoso/jobs/branches/main/protection')).status).toBe(404);
    const hidden = scenario();
    hidden.repos.find((r: any) => r.name === 'web-app').protectionHidden = true;
    expect((await (await start({ scenario: hidden })).get('/repos/contoso/web-app/branches/main/protection')).status).toBe(403);
  });

  it('lists the ruleset rules that apply to a branch, readable without admin rights', async () => {
    const { get } = await start({ scenario: scenario() });
    const rules = (await get('/repos/contoso/web-app/rules/branches/main')).json<any[]>();
    expect(rules.map((r) => r.type)).toEqual(['required_status_checks', 'pull_request']);
    expect(rules[0].parameters.required_status_checks).toEqual([{ context: 'security' }]);
    expect(rules[1].parameters.required_approving_review_count).toBe(1);
    expect((await get('/repos/contoso/web-app/rules/branches/other')).json<any[]>()).toEqual([]);
  });

  it('gives the combined commit status and the commit a review was made on', async () => {
    const { get } = await start({ scenario: scenario() });
    const pr = (await get('/repos/contoso/web-app/pulls/101')).json<any>();
    const st = (await get(`/repos/contoso/web-app/commits/${pr.head.sha}/status`)).json<any>();
    expect(st).toMatchObject({ state: 'failure', total_count: 1, statuses: [{ context: 'ci/legacy', state: 'error' }] });
    expect((await get('/repos/contoso/web-app/pulls/101/reviews')).json<any[]>()[0].commit_id).toBe(SHA_A);
  });
});

describe('code owner review and the repo itself', () => {
  it('shows a required code owner review in protection and in rulesets', async () => {
    const s = scenario();
    const web = s.repos.find((r: any) => r.name === 'web-app');
    web.branchProtection = { codeOwnerReview: true };
    web.rulesets = [{ name: 'owners', codeOwnerReview: true }];
    const { get } = await start({ scenario: s });
    expect((await get('/repos/contoso/web-app/branches/main/protection')).json<any>().required_pull_request_reviews.require_code_owner_reviews).toBe(true);
    expect((await get('/repos/contoso/web-app/rules/branches/main')).json<any[]>()[0].parameters.require_code_owner_review).toBe(true);
    expect((await (await start({ scenario: scenario() })).get('/repos/contoso/web-app/branches/main/protection')).json<any>().required_pull_request_reviews.require_code_owner_reviews).toBe(false);
  });

  it('answers the repo itself, with its default branch, and 404 for one that is not there', async () => {
    const { get } = await start({ scenario: scenario() });
    expect((await get('/repos/contoso/web-app')).json<any>()).toMatchObject({ full_name: 'contoso/web-app', default_branch: 'main' });
    expect((await get('/repos/contoso/nope')).status).toBe(404);
  });
});

describe('GraphQL beyond the review threads', () => {
  const post = async (mock: any, query: string, variables: object = {}): Promise<any> =>
    (await mock.app.inject({ method: 'POST', url: '/graphql', headers: AUTH, payload: { query, variables } })).json();
  const vars = { owner: 'contoso', name: 'web-app', number: 101 };

  it('answers closing issues, force pushes and the rate cost for the fields asked, and no others', async () => {
    const { mock } = await start({ scenario: scenario() });
    const body = await post(mock, 'query Detail($owner:String!,$name:String!,$number:Int!){ rateLimit{cost remaining resetAt} repository(owner:$owner,name:$name){ pullRequest(number:$number){ closingIssuesReferences(first:10){nodes{number title state}} timelineItems(first:50,itemTypes:[HEAD_REF_FORCE_PUSHED_EVENT]){nodes{... on HeadRefForcePushedEvent{createdAt afterCommit{oid}}}} } } }', vars);
    const pr = body.data.repository.pullRequest;
    expect(pr.reviewThreads).toBeUndefined();
    expect(pr.closingIssuesReferences.nodes).toMatchObject([{ number: 9, title: 'Filters reset', state: 'OPEN' }]);
    expect(pr.timelineItems.nodes).toEqual([{ __typename: 'HeadRefForcePushedEvent', createdAt: '2026-02-28T09:00:00Z', afterCommit: { oid: SHA_A } }]);
    expect(body.data.rateLimit).toMatchObject({ cost: 1, remaining: 4999 });
  });

  it('gives each comment author a type and the node id REST gives the same user', async () => {
    const { mock, get } = await start({ scenario: scenario() });
    const body = await post(mock, 'query T($owner:String!,$name:String!,$number:Int!){ repository(owner:$owner,name:$name){ pullRequest(number:$number){ reviewThreads(first:10){nodes{id comments(first:10){nodes{author{login __typename}}}}} } } }', vars);
    const author = body.data.repository.pullRequest.reviewThreads.nodes[0].comments.nodes[0].author;
    const rest = (await get('/repos/contoso/web-app/pulls/101')).json<any>().user;
    expect(author).toMatchObject({ login: 'priya-raman', __typename: 'User', id: expect.stringMatching(/^U_/) });
    expect(rest.node_id).toMatch(/^U_/);
  });
});

// F04 T004 (#49): the assignees on a PR, and the commits of a PR with their full messages, which is where the trailers are.
describe('assignees and commits of a pull request', () => {
  const withProvenance = (): any => {
    const s = defaultScenarioJson() as any;
    const pr = s.repos.find((r: any) => r.name === 'web-app').prs.find((p: any) => p.number === 101);
    pr.assignees = ['priya-raman', 'autofix-agent[bot]'];
    pr.commitMessages = ['Add the filter', 'Fix the reset\n\nCo-Authored-By: Autofix Agent <agent@example.test>'];
    return s;
  };

  it('lists the assignees on the PR payload, and none by default', async () => {
    const { get } = await start({ scenario: withProvenance() });
    const pr = (await get('/repos/contoso/web-app/pulls/101')).json<any>();
    expect(pr.assignees.map((u: any) => u.login)).toEqual(['priya-raman', 'autofix-agent[bot]']);
    expect(pr.assignee.login).toBe('priya-raman');
    const plain = (await (await start()).get('/repos/contoso/web-app/pulls/102')).json<any>();
    expect(plain.assignees).toEqual([]);
    expect(plain.assignee).toBeNull();
  });

  it('lists the commits oldest first with their whole messages, and pages them', async () => {
    const { get } = await start({ scenario: withProvenance() });
    const commits = (await get('/repos/contoso/web-app/pulls/101/commits')).json<any[]>();
    expect(commits.map((c) => c.commit.message)).toEqual(['Add the filter', 'Fix the reset\n\nCo-Authored-By: Autofix Agent <agent@example.test>']);
    expect(commits.every((c) => /^[0-9a-f]{40}$/.test(c.sha))).toBe(true);
    const page = await get('/repos/contoso/web-app/pulls/101/commits?per_page=1');
    expect(page.json<any[]>()).toHaveLength(1);
    expect(String(page.headers['link'])).toContain('rel="next"');
  });

  it('gives a PR with no messages one plain commit for each of its commits, and refuses an unknown PR', async () => {
    const { get } = await start();
    const commits = (await get('/repos/contoso/web-app/pulls/101/commits')).json<any[]>();
    expect(commits.length).toBeGreaterThanOrEqual(1);
    expect(commits.every((c) => !/:\s/.test(String(c.commit.message).split('\n').slice(2).join('\n')))).toBe(true);
    expect((await get('/repos/contoso/web-app/pulls/9999/commits')).status).toBe(404);
  });

  it('refuses a scenario that assigns an account it does not define', async () => {
    const s = withProvenance();
    s.repos.find((r: any) => r.name === 'web-app').prs.find((p: any) => p.number === 101).assignees = ['nobody-here'];
    await expect(start({ scenario: s })).rejects.toThrow(/assignees/);
  });
});
