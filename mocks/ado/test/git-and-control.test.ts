/* eslint-disable @typescript-eslint/no-explicit-any */
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { loadScenario } from '@prdash/mock-shared';
import { afterEach, describe, expect, it } from 'vitest';
import { PAT, basic, defaultScenarioJson, start } from './helpers.js';

const run = promisify(execFile);
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
const git = async (cwd: string, ...args: string[]): Promise<string> => (await run('git', args, { cwd, env: ENV })).stdout.trim();

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanup.length > 0) await cleanup.pop()?.();
});
const tmp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'prdash-ado-'));
  // Windows keeps a folder busy for a moment after git exits (and does not let go of an open repository file): retry,
  // and do not fail the run for a temp folder the runner throws away.
  cleanup.push(() => {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (e) {
      if (process.platform !== 'win32') throw e;
    }
  });
  return dir;
};
const V = 'api-version=7.1';
const H = { authorization: basic(PAT), 'content-type': 'application/json' };

async function startGit(over: Parameters<typeof start>[0] = {}) {
  const s = await start({ git: true, ...over });
  cleanup.push(() => s.mock.close());
  const url = await s.mock.listen(0);
  const repoUrl = (repo: string, pat = PAT): string => `http://:${pat}@${url.slice('http://'.length)}/contoso/Billing%20Platform/_git/${repo}`;
  return { ...s, url, repoUrl };
}
const api = async (url: string, path: string, init: RequestInit = {}) => {
  const res = await fetch(`${url}/contoso/Billing%20Platform/_apis${path}${path.includes('?') ? '&' : '?'}${V}`, { ...init, headers: { ...H, ...init.headers } });
  return { status: res.status, body: (await res.json().catch(() => undefined)) as any };
};

// Real git over HTTP: a clone takes seconds on a Windows runner.
describe('git over HTTP', { timeout: 60_000 }, () => {
  it('clones the repo, and the PR source and target commits are real commits in it', async () => {
    const { repoUrl, get, mock } = await startGit();
    const dir = tmp();
    await git(dir, 'clone', '--quiet', repoUrl('billing-api'), 'work');
    const work = join(dir, 'work');
    const pr = (await get('/contoso/Billing%20Platform/_apis/git/repositories/billing-api/pullrequests/2002')).json<any>();
    const source = pr.lastMergeSourceCommit.commitId;
    expect(await git(work, 'rev-parse', 'origin/feature/statement-export')).toBe(source);
    expect(await git(work, 'rev-parse', 'origin/main')).toBe(pr.lastMergeTargetCommit.commitId);
    expect(await git(work, 'cat-file', '-t', source)).toBe('commit');
    expect(mock.git?.branches('Billing Platform/billing-api').get('feature/statement-export')).toBe(source);
  });

  it('fetches a stacked PR on top of the PR it targets', async () => {
    const { repoUrl, get } = await startGit();
    const dir = tmp();
    await git(dir, 'init', '--quiet');
    await git(dir, 'fetch', '--quiet', repoUrl('jobs'), '+refs/heads/*:refs/remotes/jobs/*');
    const child = (await get('/contoso/Billing%20Platform/_apis/git/repositories/jobs/pullrequests/2011')).json<any>();
    const parent = (await get('/contoso/Billing%20Platform/_apis/git/repositories/jobs/pullrequests/2010')).json<any>();
    expect(child.lastMergeTargetCommit.commitId).toBe(parent.lastMergeSourceCommit.commitId);
    expect(await git(dir, 'merge-base', child.lastMergeSourceCommit.commitId, parent.lastMergeSourceCommit.commitId)).toBe(parent.lastMergeSourceCommit.commitId);
  });

  it('asks for credentials, refuses a wrong PAT and never takes a push', async () => {
    const { url, repoUrl, mock } = await startGit();
    const anon = await fetch(`${url}/contoso/Billing%20Platform/_git/jobs/info/refs?service=git-upload-pack`);
    expect(anon.status).toBe(401);
    expect(anon.headers.get('www-authenticate')).toMatch(/^Basic/);
    const dir = tmp();
    await expect(git(dir, 'clone', '--quiet', repoUrl('jobs', 'mock-ado-pat-wrong'), 'x')).rejects.toThrow();
    await git(dir, 'clone', '--quiet', repoUrl('jobs'), 'work');
    const work = join(dir, 'work');
    await git(work, 'config', 'user.email', 'a@example.invalid');
    await git(work, 'config', 'user.name', 'A');
    await git(work, 'commit', '--allow-empty', '-m', 'x', '--quiet');
    await expect(git(work, 'push', 'origin', 'HEAD:refs/heads/new')).rejects.toThrow();
    expect(mock.git?.branches('Billing Platform/jobs').has('new')).toBe(false);
    expect(mock.writeLog.list().length).toBeGreaterThan(0);
    expect(mock.writeLog.list().every((w) => w.url.includes('git-receive-pack'))).toBe(true);
  });

  it('answers 404 for a repo that is not there and 501 when started without git', async () => {
    const { url } = await startGit();
    const none = await fetch(`${url}/contoso/Billing%20Platform/_git/nope/info/refs?service=git-upload-pack`, { headers: { authorization: basic(PAT) } });
    expect(none.status).toBe(404);
    const plain = await start();
    cleanup.push(() => plain.mock.close());
    const base = await plain.mock.listen(0);
    const res = await fetch(`${base}/contoso/Billing%20Platform/_git/jobs/info/refs?service=git-upload-pack`, { headers: { authorization: basic(PAT) } });
    expect(res.status).toBe(501);
  });

  it('meets faults like any call: a 503 on a clone, then fine', async () => {
    const { mock, repoUrl } = await startGit();
    const dir = tmp();
    mock.faults.add({ kind: 'server-error', status: 503, times: 1 });
    await expect(git(dir, 'clone', '--quiet', repoUrl('jobs'), 'down')).rejects.toThrow(/503/);
    await git(dir, 'clone', '--quiet', repoUrl('jobs'), 'again');
  });

  it('completing a PR merges it in the repo: a fetch sees the new target, and the PR reads back completed', async () => {
    const { url, repoUrl } = await startGit();
    const dir = tmp();
    await git(dir, 'clone', '--quiet', repoUrl('jobs'), 'work');
    const work = join(dir, 'work');
    const before = await git(work, 'rev-parse', 'origin/main');
    const pr = (await api(url, '/git/repositories/jobs/pullrequests/2010')).body;
    const res = await api(url, '/git/repositories/jobs/pullrequests/2010', {
      method: 'PATCH', body: JSON.stringify({ status: 'completed', lastMergeSourceCommit: { commitId: pr.lastMergeSourceCommit.commitId }, completionOptions: { mergeStrategy: 'noFastForward' } }),
    });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('completed');
    const merged = res.body.lastMergeCommit.commitId as string;
    await git(work, 'fetch', '--quiet', 'origin');
    expect(await git(work, 'rev-parse', 'origin/main')).toBe(merged);
    await git(work, 'merge-base', '--is-ancestor', before, merged);
    await git(work, 'merge-base', '--is-ancestor', pr.lastMergeSourceCommit.commitId, merged);
  });

  it('a PR that conflicts with the target after another completes stays active, and says so', async () => {
    const scenario = defaultScenarioJson();
    const jobs = scenario.ado.projects[0].repos.find((r: any) => r.name === 'jobs');
    for (const p of scenario.ado.projects[0].policies) p.isBlocking = false;
    const pr = (id: number, by: string) => ({
      id, title: `Edit ${id}`, createdBy: by, sourceBranch: `edit/${id}`, creationDate: '2026-03-01T10:00:00Z',
      iterations: [{ createdDate: '2026-03-01T10:00:00Z', reason: 'create', changes: [{ path: '/jobs/same.py', changeType: 'edit' }] }],
    });
    jobs.prs.push(pr(2101, 'mina-okafor'), pr(2102, 'sofia-alvarez'));
    const { url } = await startGit({ scenario });
    const complete = async (id: number) => {
      const cur = (await api(url, `/git/repositories/jobs/pullrequests/${id}`)).body;
      return api(url, `/git/repositories/jobs/pullrequests/${id}`, { method: 'PATCH', body: JSON.stringify({ status: 'completed', lastMergeSourceCommit: { commitId: cur.lastMergeSourceCommit.commitId } }) });
    };
    expect((await complete(2101)).body.status).toBe('completed');
    const second = await complete(2102);
    expect(second.status).toBe(200);
    expect(second.body).toMatchObject({ status: 'active', mergeStatus: 'conflicts', mergeFailureType: 'conflicts' });
  });
});

describe('scenarios at runtime', () => {
  it('lists the scenarios and switches: new world, writes and faults start over', async () => {
    const { mock, get } = await start();
    await mock.app.inject({ method: 'POST', url: `/contoso/Billing%20Platform/_apis/git/repositories/billing-api/pullrequests/2002/threads?${V}`, headers: H, payload: { comments: [{ content: 'x' }] } });
    mock.faults.add({ kind: 'server-error' });
    const list = (await mock.app.inject({ method: 'GET', url: '/__mock/scenario' })).json<any>();
    expect(list.name).toBe('default');
    expect(list.available).toEqual(expect.arrayContaining(['default', 'empty-org', 'large-queue', 'rate-limited', 'offline', 'token-expired']));
    const res = await mock.app.inject({ method: 'POST', url: '/__mock/scenario', payload: { name: 'empty-org' } });
    expect(res.json()).toEqual({ name: 'empty-org' });
    expect(mock.writeLog.list()).toEqual([]);
    expect(mock.faults.list()).toEqual([]);
    expect((await get('/contoso/_apis/projects')).status).toBe(200);
    expect((await get('/contoso/Billing%20Platform/_apis/git/pullrequests')).json<any>().count).toBe(0);
  });

  it('serving the same name again puts the seed back, undoing writes', async () => {
    const { mock, get } = await start();
    const url = '/contoso/Billing%20Platform/_apis/git/repositories/billing-api/pullrequests/2002';
    await mock.app.inject({ method: 'PATCH', url: `${url}?${V}`, headers: H, payload: { status: 'abandoned' } });
    expect((await get(url)).json<any>().status).toBe('abandoned');
    await mock.app.inject({ method: 'POST', url: '/__mock/scenario', payload: { name: 'default' } });
    expect((await get(url)).json<any>().status).toBe('active');
  });

  it('refuses an invalid scenario with every problem, and an unknown name with the list', async () => {
    const { mock } = await start();
    const bad = await mock.app.inject({ method: 'POST', url: '/__mock/scenario', payload: { scenario: { name: 'x' } } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().problems.length).toBeGreaterThan(0);
    const unknown = await mock.app.inject({ method: 'POST', url: '/__mock/scenario', payload: { name: 'nope' } });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().available).toContain('default');
    expect(mock.world.name).toBe('default');
  });

  it('the scenarios that carry faults start with them', async () => {
    const limited = await start({ scenario: loadScenario('rate-limited') });
    expect((await limited.get('/contoso/_apis/projects')).status).toBe(429);
    const expired = await start({ scenario: loadScenario('token-expired') });
    expect((await expired.get('/contoso/_apis/projects')).status).toBe(401);
  });

  it('empty-org has people and repos but nothing to review; large-queue has hundreds of PRs, paged', async () => {
    const empty = await start({ scenario: loadScenario('empty-org') });
    expect((await empty.get('/contoso/_apis/git/repositories')).json<any>().count).toBeGreaterThan(0);
    expect((await empty.get('/contoso/Billing%20Platform/_apis/git/pullrequests?searchCriteria.status=all')).json<any>().count).toBe(0);
    const large = await start({ scenario: loadScenario('large-queue') });
    const first = (await large.get('/contoso/Billing%20Platform/_apis/git/pullrequests?$top=50')).json<any>();
    expect(first.count).toBe(50);
    const all = (await large.get('/contoso/Billing%20Platform/_apis/git/pullrequests?$top=500')).json<any>();
    expect(all.count).toBeGreaterThanOrEqual(100);
  });
});

describe('faults at runtime', () => {
  it('adds, lists and clears faults over HTTP, as a dev session would', async () => {
    const { mock, get } = await start();
    const add = await mock.app.inject({ method: 'POST', url: '/__mock/faults', payload: { faults: ['latency:250', { kind: 'server-error', status: 502, times: 1 }] } });
    expect(add.json().faults).toHaveLength(2);
    expect((await get('/contoso/_apis/projects')).status).toBe(502);
    expect((await get('/contoso/_apis/projects')).status).toBe(200);
    expect((await mock.app.inject({ method: 'DELETE', url: '/__mock/faults' })).statusCode).toBe(204);
    expect(mock.faults.list()).toEqual([]);
  });

  it('refuses an unknown fault with the list of known ones', async () => {
    const { mock } = await start();
    const res = await mock.app.inject({ method: 'POST', url: '/__mock/faults', payload: { faults: ['nonsense'] } });
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toContain('offline');
    expect((await mock.app.inject({ method: 'POST', url: '/__mock/faults', payload: { faults: [{ kind: 'offline', mode: 'sideways' }] } })).statusCode).toBe(400);
  });
});

describe('offline', () => {
  const projects = (url: string) => fetch(`${url}/contoso/_apis/projects?${V}`, { headers: { authorization: basic(PAT) } });

  it('reset: the connection is dropped before any answer, the control endpoints still answer, and clearing the fault ends it', async () => {
    const { mock } = await start();
    cleanup.push(() => mock.close());
    const url = await mock.listen(0);
    mock.faults.add({ kind: 'offline', mode: 'reset' });
    await expect(projects(url)).rejects.toMatchObject({ cause: { code: expect.stringMatching(/ECONNRESET|UND_ERR_SOCKET/) } });
    await expect(fetch(`${url}/contoso/_apis/projects`)).rejects.toThrow();
    expect((await fetch(`${url}/__mock/faults`)).status).toBe(200);
    await fetch(`${url}/__mock/faults`, { method: 'DELETE' });
    expect((await projects(url)).status).toBe(200);
  });

  it('reset works per request, from the header', async () => {
    const { mock } = await start();
    cleanup.push(() => mock.close());
    const url = await mock.listen(0);
    await expect(fetch(`${url}/contoso/_apis/projects?${V}`, { headers: { authorization: basic(PAT), 'x-mock-fault': 'offline:reset' } })).rejects.toThrow();
    expect((await projects(url)).status).toBe(200);
  });

  it('refused: connects fail with ECONNREFUSED until restored, or for the time asked', async () => {
    const { mock } = await start();
    cleanup.push(() => mock.close());
    const url = await mock.listen(0);
    mock.refuse();
    await expect(fetch(`${url}/__mock/health`)).rejects.toMatchObject({ cause: { code: 'ECONNREFUSED' } });
    await mock.restore();
    expect((await fetch(`${url}/__mock/health`)).status).toBe(200);
    const res = await fetch(`${url}/__mock/faults`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ faults: [{ kind: 'offline', mode: 'refused', forMs: 300 }] }) });
    expect(res.status).toBe(200);
    await new Promise((r) => setTimeout(r, 120));
    await expect(fetch(`${url}/__mock/health`)).rejects.toMatchObject({ cause: { code: 'ECONNREFUSED' } });
    await new Promise((r) => setTimeout(r, 450));
    expect((await fetch(`${url}/__mock/health`)).status).toBe(200);
  });

  it('the offline scenario resets every call from the start', async () => {
    const { mock } = await start({ scenario: loadScenario('offline') });
    cleanup.push(() => mock.close());
    const url = await mock.listen(0);
    await expect(projects(url)).rejects.toThrow();
    await fetch(`${url}/__mock/scenario`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'default' }) });
    expect((await projects(url)).status).toBe(200);
  });
});
