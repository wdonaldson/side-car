/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import { JOBS, ORG, P, REPO, defaultScenarioJson, start, type Started } from './helpers.js';

const PRS = `${REPO}/pullrequests`;

async function idOf(s: Started, text: string): Promise<string> {
  return (await s.get(`${ORG}/identities?searchFilter=General&filterValue=${text}`, { version: '7.1-preview.1' })).json<any>().value[0].id;
}
const numbers = (r: { json<T>(): T }): number[] => r.json<{ value: { pullRequestId: number }[] }>().value.map((p) => p.pullRequestId);

describe('projects, repositories and teams', () => {
  it('lists projects and gets one', async () => {
    const { get } = await start();
    const list = (await get(`${ORG}/projects`)).json<any>();
    expect(list).toMatchObject({ count: 1, value: [{ name: 'Billing Platform', state: 'wellFormed', visibility: 'private' }] });
    expect(list.value[0].id).toMatch(/^[0-9a-f-]{36}$/);
    expect((await get(`${ORG}/projects/Nope`)).status).toBe(404);
  });

  it('lists repositories per project and across the org, and gets one by name or id', async () => {
    const { get } = await start();
    const repos = (await get(`${P}/git/repositories`)).json<any>();
    expect(repos.count).toBe(2);
    expect(repos.value.map((r: any) => r.name)).toEqual(['billing-api', 'jobs']);
    expect(repos.value[0]).toMatchObject({ defaultBranch: 'refs/heads/main', isDisabled: false, project: { name: 'Billing Platform' } });
    expect((await get(`${ORG}/git/repositories`)).json<any>().count).toBe(2);
    expect((await get(`${P}/git/repositories/${repos.value[1].id}`)).json<any>().name).toBe('jobs');
    const missing = await get(`${P}/git/repositories/nope`);
    expect(missing.status).toBe(404);
    expect(missing.json().message).toMatch(/^TF401019: /);
  });

  it('lists teams, one team and its members', async () => {
    const { get } = await start();
    const teams = (await get(`${ORG}/projects/Billing%20Platform/teams`)).json<any>();
    expect(teams.value.map((t: any) => t.name)).toEqual(['Billing Platform Team', 'Data Team']);
    expect(teams.value[0]).toMatchObject({ projectName: 'Billing Platform' });
    expect((await get(`${ORG}/projects/Billing%20Platform/teams/Data%20Team`)).json<any>().name).toBe('Data Team');
    const members = (await get(`${ORG}/projects/Billing%20Platform/teams/Data%20Team/members`)).json<any>();
    expect(members.value.map((m: any) => m.identity.displayName)).toEqual(['Mina Okafor', 'Sofia Alvarez']);
    expect(members.value[0]).toMatchObject({ isTeamAdmin: false, identity: { uniqueName: 'mina.okafor@contoso.example' } });
    expect((await get(`${ORG}/projects/Billing%20Platform/teams/Nope`)).status).toBe(404);
  });
});

describe('pull request lists', () => {
  it('lists active PRs newest first, per repo, per project and per org', async () => {
    const { get } = await start();
    expect(numbers(await get(PRS))).toEqual([2003, 2002, 2001]);
    expect(numbers(await get(`${JOBS}/pullrequests`))).toEqual([2011, 2010]);
    expect(numbers(await get(`${P}/git/pullrequests`))).toEqual([2003, 2002, 2011, 2010, 2001]);
    expect(numbers(await get(`${ORG}/git/pullrequests`))).toEqual([2003, 2002, 2011, 2010, 2001]);
  });

  it('answers to both spellings of the resource names clients use', async () => {
    const { get } = await start();
    for (const url of [`${REPO}/pullRequests/2001`, `${REPO}/pullrequests/2001`, `${REPO}/pullRequests/2001/workItems`, `${REPO}/pullRequests/2001/workitems`]) {
      expect((await get(url)).status, url).toBe(200);
    }
    expect(numbers(await get(`${REPO}/pullRequests`))).toEqual([2003, 2002, 2001]);
  });

  it('filters by status', async () => {
    const { get } = await start();
    const q = (s: string) => get(`${PRS}?searchCriteria.status=${s}`);
    expect(numbers(await q('completed'))).toEqual([2004]);
    expect(numbers(await q('all'))).toEqual([2003, 2002, 2001, 2004]);
    expect(numbers(await get(`${JOBS}/pullrequests?searchCriteria.status=abandoned`))).toEqual([2012]);
    expect((await q('bogus')).status).toBe(400);
  });

  it('filters by creator and reviewer identity ids, and by branch', async () => {
    const s = await start();
    const tomas = await idOf(s, 'tomas');
    const jun = await idOf(s, 'jun');
    expect(numbers(await s.get(`${PRS}?searchCriteria.creatorId=${tomas}`))).toEqual([2002, 2001]);
    expect(numbers(await s.get(`${PRS}?searchCriteria.reviewerId=${jun}`))).toEqual([2001]);
    expect(numbers(await s.get(`${PRS}?searchCriteria.sourceRefName=refs/heads/fix/line-item-rounding`))).toEqual([2001]);
    expect(numbers(await s.get(`${P}/git/pullrequests?searchCriteria.targetRefName=refs/heads/feature/retry-backoff`))).toEqual([2011]);
  });

  it('pages with $top and $skip', async () => {
    const { get } = await start();
    expect(numbers(await get(`${PRS}?$top=1`))).toEqual([2003]);
    expect(numbers(await get(`${PRS}?$top=1&$skip=1`))).toEqual([2002]);
    expect(numbers(await get(`${PRS}?$skip=5`))).toEqual([]);
  });
});

describe('pull request details', () => {
  it('shapes a PR with reviewers, votes, required flags and branch refs', async () => {
    const { get } = await start();
    const pr = (await get(`${PRS}/2001`)).json<any>();
    expect(pr).toMatchObject({
      pullRequestId: 2001, codeReviewId: 2001, status: 'active', isDraft: false, mergeStatus: 'conflicts', supportsIterations: true,
      title: 'Round invoice totals per line item',
      sourceRefName: 'refs/heads/fix/line-item-rounding', targetRefName: 'refs/heads/main',
      createdBy: { displayName: 'Tomas Berg', uniqueName: 'tomas.berg@contoso.example' },
      repository: { name: 'billing-api', project: { name: 'Billing Platform' } },
      labels: [{ name: 'bug', active: true }],
    });
    expect(pr.lastMergeSourceCommit.commitId).toMatch(/^[0-9a-f]{40}$/);
    expect(pr.lastMergeTargetCommit.commitId).toMatch(/^[0-9a-f]{40}$/);
    expect(pr.creationDate).toBe('2026-02-20T10:00:00Z');
    expect(pr.artifactId).toBe(`vstfs:///CodeReview/CodeReviewId/${pr.repository.project.id}/2001`);
    expect(pr.reviewers.map((r: any) => [r.displayName, r.vote, r.isRequired])).toEqual([
      ['Jun Takeda', -5, true],
      ['[Billing Platform]\\Billing Platform Team', 0, false],
      ['Priya Raman', 10, false],
    ]);
    expect(pr.reviewers[1]).toMatchObject({ isContainer: true });
    expect(pr.reviewers[0]).toMatchObject({ hasDeclined: false, isFlagged: false, uniqueName: 'jun.takeda@contoso.example' });
  });

  it('marks drafts, agent authors, completed and stacked PRs', async () => {
    const { get } = await start();
    expect((await get(`${PRS}/2002`)).json<any>().isDraft).toBe(true);
    expect((await get(`${PRS}/2003`)).json<any>().createdBy.displayName).toBe('Autofix Agent');
    const done = (await get(`${PRS}/2004`)).json<any>();
    expect(done).toMatchObject({ status: 'completed', closedDate: '2026-02-12T12:00:00Z' });
    expect((await get(`${JOBS}/pullrequests/2011`)).json<any>().targetRefName).toBe('refs/heads/feature/retry-backoff');
  });

  it('gets a PR by id alone at project level, and answers 404 TF401180 for a PR that is not there', async () => {
    const { get } = await start();
    expect((await get(`${P}/git/pullrequests/2010`)).json<any>().repository.name).toBe('jobs');
    for (const url of [`${PRS}/9999`, `${JOBS}/pullrequests/2001`]) {
      const res = await get(url);
      expect(res.status, url).toBe(404);
      expect(res.json().message).toMatch(/^TF401180: /);
    }
  });

  it('lists reviewers and one reviewer', async () => {
    const { get } = await start();
    const list = (await get(`${PRS}/2001/reviewers`)).json<any>();
    expect(list.count).toBe(3);
    expect(list.value.map((r: any) => r.vote)).toEqual([-5, 0, 10]);
    expect((await get(`${PRS}/2001/reviewers/${list.value[2].id}`)).json<any>().displayName).toBe('Priya Raman');
    expect((await get(`${PRS}/2001/reviewers/00000000-0000-0000-0000-000000000000`)).status).toBe(404);
  });

  it('lists work items linked to a PR', async () => {
    const { get } = await start();
    const w = (await get(`${PRS}/2001/workitems`)).json<any>();
    expect(w.count).toBe(2);
    expect(w.value.map((x: any) => x.id)).toEqual(['4101', '4102']);
    expect(w.value[0].url).toContain('/_apis/wit/workItems/4101');
    expect((await get(`${PRS}/2002/workitems`)).json<any>()).toEqual({ count: 0, value: [] });
  });
});

describe('iterations and changes', () => {
  it('lists iterations with commits and the reason for each push', async () => {
    const { get } = await start();
    const its = (await get(`${PRS}/2001/iterations`)).json<any>();
    expect(its.count).toBe(2);
    expect(its.value.map((i: any) => [i.id, i.reason, i.description])).toEqual([[1, 'create', 'Initial change'], [2, 'push', 'Address review']]);
    expect(its.value[1].sourceRefCommit.commitId).toMatch(/^[0-9a-f]{40}$/);
    expect(its.value[1].sourceRefCommit.commitId).not.toBe(its.value[0].sourceRefCommit.commitId);
    expect(its.value[0].targetRefCommit.commitId).toBe(its.value[1].targetRefCommit.commitId);
    expect(its.value[1]).toMatchObject({ author: { displayName: 'Tomas Berg' }, createdDate: '2026-03-01T09:15:00Z' });
    const one = (await get(`${PRS}/2001/iterations/2`)).json<any>();
    expect(one.id).toBe(2);
    expect((await get(`${PRS}/2001/iterations/3`)).status).toBe(404);
  });

  it('gives a PR with no scripted iterations one empty iteration', async () => {
    const { get } = await start();
    const its = (await get(`${JOBS}/pullrequests/2012/iterations?`)).json<any>();
    expect(its.count).toBe(1);
    expect((await get(`${JOBS}/pullrequests/2012/iterations/1/changes`)).json<any>().changeEntries).toEqual([]);
  });

  it('lists the changes of an iteration', async () => {
    const { get } = await start();
    const c = (await get(`${PRS}/2001/iterations/2/changes`)).json<any>();
    expect(c.changeEntries.map((e: any) => [e.changeId, e.changeType, e.item.path])).toEqual([
      [1, 'edit', '/src/Billing/InvoiceCalculator.cs'],
      [2, 'edit', '/tests/Billing.Tests/InvoiceCalculatorTests.cs'],
      [3, 'add', '/src/Billing/Rounding.cs'],
    ]);
    expect(c.changeEntries[0].item.objectId).toMatch(/^[0-9a-f]{40}$/);
    expect(c.changeEntries[0].changeTrackingId).toBe(1);
    expect(c).toMatchObject({ nextSkip: 0, nextTop: 0 });
    expect((await get(`${PRS}/2001/iterations/1/changes`)).json<any>().changeEntries).toHaveLength(2);
  });

  it('answers $compareTo with what the iterations after it changed, each path once', async () => {
    const scenario = defaultScenarioJson();
    const pr = scenario.ado.projects[0].repos[0].prs.find((x: any) => x.id === 2001);
    pr.iterations = [
      { createdDate: '2026-02-20T10:00:00Z', changes: [{ path: '/a.cs' }, { path: '/b.cs' }] },
      { createdDate: '2026-02-21T10:00:00Z', changes: [{ path: '/a.cs' }] },
      { createdDate: '2026-02-22T10:00:00Z', changes: [{ path: '/a.cs' }, { path: '/c.cs' }] },
    ];
    const { get } = await start({ scenario });
    const paths = async (q: string) => (await get(`${PRS}/2001/iterations/3/changes${q}`)).json<any>().changeEntries.map((e: any) => e.item.path);
    expect(await paths('')).toEqual(['/a.cs', '/c.cs']);
    expect(await paths('?$compareTo=1')).toEqual(['/a.cs', '/c.cs']);
    expect(await paths('?$compareTo=2')).toEqual(['/a.cs', '/c.cs']);
    expect((await get(`${PRS}/2001/iterations/2/changes?$compareTo=1`)).json<any>().changeEntries.map((e: any) => e.item.path)).toEqual(['/a.cs']);
  });

  it('reports a file thread\'s iteration context, and lists the statuses outside services posted', async () => {
    const scenario = defaultScenarioJson();
    const pr = scenario.ado.projects[0].repos[0].prs.find((x: any) => x.id === 2001);
    pr.threads[0].iteration = 1;
    pr.statuses = [{ name: 'scan', genre: 'security', state: 'failed' }];
    const { get } = await start({ scenario });
    const threads = (await get(`${PRS}/2001/threads`)).json<any>().value;
    expect(threads[0].pullRequestThreadContext.iterationContext).toEqual({ firstComparingIteration: 1, secondComparingIteration: 1 });
    expect(threads.find((t: any) => t.threadContext === null).pullRequestThreadContext).toBeNull();
    const statuses = (await get(`${PRS}/2001/statuses`)).json<any>().value;
    expect(statuses).toHaveLength(1);
    expect(statuses[0]).toMatchObject({ state: 'failed', context: { name: 'scan', genre: 'security' } });
    expect((await get(`${PRS}/2003/statuses`)).json<any>().value).toEqual([]);
  });

  it('pages changes with $top and $skip and says where the next page starts', async () => {
    const { get } = await start();
    const first = (await get(`${PRS}/2001/iterations/2/changes?$top=2`)).json<any>();
    expect(first.changeEntries).toHaveLength(2);
    expect(first).toMatchObject({ nextSkip: 2, nextTop: 2 });
    const second = (await get(`${PRS}/2001/iterations/2/changes?$top=2&$skip=2`)).json<any>();
    expect(second.changeEntries.map((e: any) => e.changeId)).toEqual([3]);
    expect(second).toMatchObject({ nextSkip: 0, nextTop: 0 });
  });
});

describe('threads and comments', () => {
  it('lists threads with status, file context and comments', async () => {
    const { get } = await start();
    const t = (await get(`${PRS}/2001/threads`)).json<any>();
    expect(t.count).toBe(4);
    expect(t.value.map((x: any) => [x.id, x.status])).toEqual([[501, 'active'], [502, 'fixed'], [503, 'active'], [504, 'closed']]);
    expect(t.value[0].threadContext).toMatchObject({ filePath: '/src/Billing/InvoiceCalculator.cs', rightFileStart: { line: 43, offset: 1 }, rightFileEnd: { line: 43 } });
    expect(t.value[2].threadContext).toBeNull();
    expect(t.value[0].comments).toHaveLength(2);
    expect(t.value[0].comments[1]).toMatchObject({ id: 2, parentCommentId: 1, commentType: 'text', author: { displayName: 'Tomas Berg' } });
    expect(t.value[0].comments[0]).toMatchObject({ parentCommentId: 0, publishedDate: '2026-02-26T15:18:00Z' });
    expect(t.value[3].comments[0].commentType).toBe('system');
    expect(t.value[0]).toMatchObject({ isDeleted: false, publishedDate: '2026-02-26T15:18:00Z', lastUpdatedDate: '2026-02-27T08:00:00Z' });
  });

  it('gets one thread and its comments', async () => {
    const { get } = await start();
    expect((await get(`${PRS}/2001/threads/503`)).json<any>().comments[0].content).toBe('Please add a test for negative lines.');
    const cs = (await get(`${PRS}/2001/threads/501/comments`)).json<any>();
    expect(cs.count).toBe(2);
    expect((await get(`${PRS}/2001/threads/501/comments/2`)).json<any>().parentCommentId).toBe(1);
    expect((await get(`${PRS}/2001/threads/999`)).status).toBe(404);
  });
});

describe('policies', () => {
  const MIN = 'fa4e907d-c16b-4a4c-9dfa-4906e5d171dd';
  const REQUIRED = 'fd2167ab-b0be-447a-8ec8-39368250530e';
  const BUILD = '0609b952-1397-4640-95ec-e00a01b2c241';

  it('lists policy configurations with their type, scope and settings', async () => {
    const { get } = await start();
    const repoId = (await get(REPO)).json<any>().id;
    const all = (await get(`${P}/policy/configurations`)).json<any>();
    expect(all.count).toBe(7);
    const byId = (id: number) => all.value.find((c: any) => c.id === id);
    expect(byId(1)).toMatchObject({
      isEnabled: true, isBlocking: true, isDeleted: false,
      type: { id: MIN, displayName: 'Minimum number of reviewers' },
      settings: { minimumApproverCount: 2, creatorVoteCounts: false, resetOnSourcePush: true, scope: [{ repositoryId: repoId, refName: 'refs/heads/main', matchKind: 'Exact' }] },
    });
    expect(byId(2).type.id).toBe(REQUIRED);
    expect(byId(2).settings).toMatchObject({ filenamePatterns: ['/src/Billing/*'], message: 'Billing owners review invoice code' });
    expect(byId(2).settings.requiredReviewerIds).toHaveLength(1);
    expect(byId(3).type.id).toBe(BUILD);
    expect(byId(3).settings).toMatchObject({ displayName: 'billing-api-ci', queueOnSourceUpdateOnly: true });
    expect(byId(5).isBlocking).toBe(false);
    expect(byId(4).settings.scope[0]).toMatchObject({ repositoryId: null, refName: 'refs/heads/main' });
  });

  it('filters by repository and branch, keeping policies that apply to every repository', async () => {
    const { get } = await start();
    const repoId = (await get(REPO)).json<any>().id;
    const forRepo = (await get(`${P}/policy/configurations?repositoryId=${repoId}&refName=refs/heads/main`)).json<any>();
    expect(forRepo.value.map((c: any) => c.id)).toEqual([1, 2, 3, 4, 5]);
    expect((await get(`${P}/policy/configurations?refName=refs/heads/other`)).json<any>().count).toBe(0);
    expect((await get(`${P}/policy/configurations/6`)).json<any>().id).toBe(6);
    expect((await get(`${P}/policy/configurations/99`)).status).toBe(404);
  });

  it('evaluates the policies for a PR from its votes, threads and work items', async () => {
    const { get } = await start();
    const pr = (await get(`${PRS}/2001`)).json<any>();
    const res = (await get(`${P}/policy/evaluations?artifactId=${encodeURIComponent(pr.artifactId)}`, { version: '7.1-preview.1' })).json<any>();
    expect(res.count).toBe(5);
    expect(Object.fromEntries(res.value.map((e: any) => [e.configuration.id, e.status]))).toEqual({
      1: 'rejected', 2: 'rejected', 3: 'rejected', 4: 'rejected', 5: 'approved',
    });
    const build = res.value.find((e: any) => e.configuration.id === 3);
    expect(build.context).toMatchObject({ buildId: 88 });
    expect(build.artifactId).toBe(pr.artifactId);
    expect(build.evaluationId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('marks required-reviewer rules as not applicable when no changed file matches, and applies scripted results', async () => {
    const { get } = await start();
    const pr = (await get(`${PRS}/2003`)).json<any>();
    const res = (await get(`${P}/policy/evaluations?artifactId=${encodeURIComponent(pr.artifactId)}`, { version: '7.1-preview.1' })).json<any>();
    expect(Object.fromEntries(res.value.map((e: any) => [e.configuration.id, e.status]))).toEqual({
      1: 'running', 2: 'notApplicable', 3: 'approved', 4: 'approved', 5: 'rejected',
    });
  });

  it('evaluates nothing for a PR whose target branch has no policies, and needs an artifact id', async () => {
    const { get } = await start();
    const stacked = (await get(`${JOBS}/pullrequests/2011`)).json<any>();
    const none = (await get(`${P}/policy/evaluations?artifactId=${encodeURIComponent(stacked.artifactId)}`, { version: '7.1-preview.1' })).json<any>();
    expect(none).toEqual({ count: 0, value: [] });
    expect((await get(`${P}/policy/evaluations`, { version: '7.1-preview.1' })).status).toBe(400);
    expect((await get(`${P}/policy/evaluations?artifactId=vstfs:///CodeReview/CodeReviewId/x/9999`, { version: '7.1-preview.1' })).status).toBe(404);
  });
});

describe('thread properties, work items, team membership and time ranges', () => {
  it('keeps the properties of a vote\'s system thread, as the service does', async () => {
    const { get } = await start();
    const t = (await get(`${PRS}/2001/threads`)).json<any>().value.find((x: any) => x.id === 504);
    expect(t.properties).toEqual({ CodeReviewThreadType: { $type: 'System.String', $value: 'VoteUpdate' }, CodeReviewVoteResult: { $type: 'System.String', $value: '-5' } });
    expect((await get(`${PRS}/2001/threads`)).json<any>().value[0].properties).toEqual({});
  });

  it('reads work items by id with the fields asked for, tags as one string', async () => {
    const { get } = await start();
    const w = (await get(`${P}/wit/workitems?ids=4101,4102&fields=System.Title,System.State,System.Tags,Microsoft.VSTS.Common.Priority`)).json<any>();
    expect(w.count).toBe(2);
    expect(w.value[0]).toMatchObject({ id: 4101, fields: { 'System.Title': 'Invoice totals differ from printed copy', 'System.State': 'Active', 'System.Tags': 'billing; rounding', 'Microsoft.VSTS.Common.Priority': 2 } });
    expect(w.value[0].fields['System.WorkItemType']).toBeUndefined();
    expect(w.value[1].fields['System.Tags']).toBeUndefined();
  });

  it('answers 404 for a work item that is not there, or null in its place when asked to omit errors', async () => {
    const { get } = await start();
    expect((await get(`${P}/wit/workitems?ids=4101,9`)).status).toBe(404);
    expect((await get(`${P}/wit/workitems?ids=4101,9&errorPolicy=omit`)).json<any>().value.map((x: any) => x?.id ?? null)).toEqual([4101, null]);
    expect((await get(`${P}/wit/workitems`)).status).toBe(400);
  });

  it('lists only the teams the caller belongs to with $mine', async () => {
    const { get } = await start();
    expect((await get(`${ORG}/projects/Billing%20Platform/teams?$mine=true`)).json<any>().value.map((t: any) => t.name)).toEqual(['Billing Platform Team']);
    expect((await get(`${ORG}/projects/Billing%20Platform/teams`)).json<any>().count).toBe(2);
  });

  it('filters pull requests by creation or closing time', async () => {
    const { get } = await start();
    const ids = async (q: string): Promise<number[]> => (await get(`${REPO}/pullRequests?searchCriteria.status=all&${q}`)).json<any>().value.map((x: any) => x.pullRequestId).sort();
    expect(await ids('searchCriteria.minTime=2026-03-01T00:00:00Z')).toEqual([2002, 2003]);
    expect(await ids('searchCriteria.maxTime=2026-02-15T00:00:00Z')).toEqual([2004]);
    expect(await ids('searchCriteria.minTime=2026-02-12T00:00:00Z&searchCriteria.queryTimeRangeType=closed')).toEqual([2004]);
    expect(await ids('searchCriteria.minTime=2026-02-13T00:00:00Z&searchCriteria.queryTimeRangeType=closed')).toEqual([]);
  });

  it('gives a service identity a service descriptor', async () => {
    const { get } = await start();
    const by = (await get(`${PRS}/2003`)).json<any>().createdBy;
    expect(by.descriptor).toMatch(/^svc\./);
    expect((await get(`${PRS}/2001`)).json<any>().createdBy.descriptor).toMatch(/^aad\./);
  });
});

describe('file content', () => {
  it('serves a file as an item with content, or as raw text', async () => {
    const { get } = await start();
    const item = (await get(`${REPO}/items?path=/README.md&includeContent=true`)).json<any>();
    expect(item).toMatchObject({ path: '/README.md', isFolder: false, content: '# billing-api\n\nSynthetic sample repository.\n' });
    const raw = await get(`${REPO}/items?path=/src/Billing/InvoiceCalculator.cs&$format=text`);
    expect(raw.body).toContain('class InvoiceCalculator');
    expect(String(raw.headers['content-type'])).toContain('text/plain');
    expect((await get(`${REPO}/items?path=/nope.txt`)).status).toBe(404);
  });

  it('serves the bytes of a file when asked to download it, as a client that reads any file does', async () => {
    const { get } = await start();
    const res = await get(`${REPO}/items?path=/README.md&download=true&versionDescriptor.version=main&versionDescriptor.versionType=branch`);
    expect(res.status).toBe(200);
    expect(String(res.headers['content-type'])).toContain('application/octet-stream');
    expect(res.body).toBe('# billing-api\n\nSynthetic sample repository.\n');
    expect((await get(`${REPO}/items?path=/README.md&$format=octetStream`)).body).toContain('# billing-api');
  });
});

describe('the Graph API', () => {
  const V = { version: '7.1-preview.1' };
  const scenario = (tweak: (s: any) => void = () => undefined) => {
    const s = defaultScenarioJson();
    s.ado.projects[0].groups = [{ name: 'Contributors', description: 'Can contribute', members: ['tomas-berg', 'priya-raman'] }];
    tweak(s);
    return s;
  };

  it('lists a project\'s groups (security groups and teams) from its descriptor, and their members as descriptors the identities read back', async () => {
    const { get } = await start({ scenario: scenario() });
    const project = (await get(`${ORG}/projects/Billing%20Platform`)).json<any>();
    const scope = (await get(`${ORG}/graph/descriptors/${project.id}`, V)).json<any>().value;
    expect(scope).toMatch(/^scp\./);
    const groups = (await get(`${ORG}/graph/groups?scopeDescriptor=${scope}`, V)).json<any>().value;
    expect(groups.map((g: any) => g.principalName)).toContain('[Billing Platform]\\Contributors');
    const contributors = groups.find((g: any) => g.displayName === 'Contributors');
    expect(contributors.descriptor).toMatch(/^vssgp\./);
    const members = (await get(`${ORG}/graph/memberships/${contributors.descriptor}?direction=down`, V)).json<any>().value;
    expect(members).toHaveLength(2);
    // As on the real service: `descriptors=` with Graph subject descriptors answers 200 with a null for each; `subjectDescriptors=` answers the identities.
    const wrong = (await get(`${ORG}/identities?descriptors=${members.map((m: any) => m.memberDescriptor).join(',')}`, { version: '7.1-preview.1' })).json<any>();
    expect(wrong.value).toEqual([null, null]);
    const ids = (await get(`${ORG}/identities?subjectDescriptors=${members.map((m: any) => m.memberDescriptor).join(',')}`, { version: '7.1-preview.1' })).json<any>().value;
    expect(ids.map((i: any) => i.properties.Account.$value).sort()).toEqual(['priya.raman@contoso.example', 'tomas.berg@contoso.example']);
    // Without a scope: every group of the organisation.
    expect((await get(`${ORG}/graph/groups`, V)).json<any>().count).toBeGreaterThanOrEqual(groups.length);
  });

  it('refuses a PAT without the identity scope with 403, and does not exist on the Server flavour', async () => {
    const limited = await start({ scenario: scenario((s) => (s.ado.tokens[0].noGraph = true)) });
    expect((await limited.get(`${ORG}/graph/groups`, V)).status).toBe(403);
    expect((await limited.get(`${ORG}/connectionData`)).status).toBe(200);
    const server = await start({ scenario: scenario(), flavor: 'server' });
    expect((await server.get(`${ORG}/graph/groups`, { version: '7.0-preview.1' })).status).toBe(404);
  });
});

// F04 T005 (#49): the commits of a PR with their messages, cut at 255 characters as the real list cuts them.
describe('commits of a pull request', () => {
  const withMessages = (messages: string[]): any => {
    const s = defaultScenarioJson() as any;
    const pr = s.ado.projects.flatMap((p: any) => p.repos.flatMap((r: any) => r.prs ?? [])).find((p: any) => p.id === 2001);
    pr.commitMessages = messages;
    return s;
  };

  it('lists a plain commit for each iteration when the scenario gives no messages', async () => {
    const { get } = await start();
    const body = (await get(`${PRS}/2001/commits`)).json<any>();
    expect(body.count).toBe(2);
    expect(body.value.map((c: any) => c.comment)).toEqual(['Change 2001, part 1', 'Change 2001, part 2']);
    expect(body.value.every((c: any) => /^[0-9a-f]{40}$/.test(c.commitId))).toBe(true);
  });

  it('lists the scripted messages in order, whole when short and cut with a flag when long', async () => {
    const long = `${'x'.repeat(300)}\n\nSigned-off-by: Hidden`;
    const { get } = await start({ scenario: withMessages(['Short\n\nSigned-off-by: Ada', long]) });
    const [a, b] = (await get(`${PRS}/2001/commits`)).json<any>().value;
    expect(a.comment).toBe('Short\n\nSigned-off-by: Ada');
    expect(a).not.toHaveProperty('commentTruncated');
    expect(b.comment).toHaveLength(255);
    expect(b.commentTruncated).toBe(true);
  });

  it('pages with a continuation token, and refuses an unknown PR', async () => {
    const { get } = await start({ scenario: withMessages(Array.from({ length: 5 }, (_, i) => `Part ${i}`)) });
    const first = await get(`${PRS}/2001/commits?$top=2`);
    expect(first.json<any>().value.map((c: any) => c.comment)).toEqual(['Part 0', 'Part 1']);
    const token = String(first.headers['x-ms-continuationtoken']);
    expect(token).not.toBe('undefined');
    const second = await get(`${PRS}/2001/commits?$top=2&continuationToken=${token}`);
    expect(second.json<any>().value.map((c: any) => c.comment)).toEqual(['Part 2', 'Part 3']);
    expect((await get(`${PRS}/9999/commits`)).status).toBe(404);
  });
});
