/* eslint-disable @typescript-eslint/no-explicit-any */
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { TOKEN, defaultScenarioJson, start } from './helpers.js';

const run = promisify(execFile);
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
const git = async (cwd: string, ...args: string[]): Promise<string> => (await run('git', args, { cwd, env: ENV })).stdout.trim();

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanup.length > 0) await cleanup.pop()?.();
});
const tmp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'prdash-gh-'));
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
async function startGit() {
  const s = await start({ git: true });
  cleanup.push(() => s.mock.close());
  const url = await s.mock.listen(0);
  return { ...s, url, repoUrl: (token = TOKEN) => `http://x-access-token:${token}@${url.slice('http://'.length)}/contoso/web-app.git` };
}
const json = async (url: string, init: RequestInit = {}) => {
  const res = await fetch(url, { ...init, headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', ...init.headers } });
  return { status: res.status, body: (await res.json().catch(() => undefined)) as any, headers: res.headers };
};

// Real git over HTTP: a clone takes seconds on a Windows runner.
describe('git over HTTP', { timeout: 60_000 }, () => {
  it('clones the repo, and the PR head and base shas are real commits in it', async () => {
    const { mock, repoUrl, get } = await startGit();
    const dir = tmp();
    await git(dir, 'clone', '--quiet', repoUrl(), 'work');
    const work = join(dir, 'work');
    const pr = (await get('/repos/contoso/web-app/pulls/101')).json<any>();
    expect(await git(work, 'rev-parse', `origin/${pr.head.ref}`)).toBe(pr.head.sha);
    expect(await git(work, 'rev-parse', 'origin/main')).toBe(pr.base.sha);
    expect(await git(work, 'cat-file', '-t', pr.head.sha)).toBe('commit');
    expect(await git(work, 'ls-tree', '-r', '--name-only', pr.head.sha)).toContain('src/queue/filters.ts');
    expect(mock.git?.branches('contoso/web-app').get(pr.head.ref)).toBe(pr.head.sha);
  });

  it('fetches a PR head by its ref and by its sha, and a stacked PR sits on its base PR', async () => {
    const { repoUrl, get } = await startGit();
    const dir = tmp();
    await git(dir, 'init', '--quiet');
    const pr = (await get('/repos/contoso/web-app/pulls/101')).json<any>();
    await git(dir, 'fetch', '--quiet', repoUrl(), 'refs/pull/101/head:refs/pull/101/head');
    expect(await git(dir, 'rev-parse', 'refs/pull/101/head')).toBe(pr.head.sha);
    await git(dir, 'fetch', '--quiet', repoUrl(), pr.base.sha);
    const jobs = repoUrl().replace('web-app', 'jobs');
    const child = (await get('/repos/contoso/jobs/pulls/13')).json<any>();
    const parent = (await get('/repos/contoso/jobs/pulls/12')).json<any>();
    expect(child.base.sha).toBe(parent.head.sha);
    await git(dir, 'fetch', '--quiet', jobs, '+refs/heads/*:refs/remotes/jobs/*');
    expect(await git(dir, 'merge-base', child.head.sha, parent.head.sha)).toBe(parent.head.sha);
  });

  it('asks for credentials, refuses a wrong token and never takes a push', async () => {
    const { url, repoUrl, mock } = await startGit();
    const anon = await fetch(`${url}/contoso/web-app.git/info/refs?service=git-upload-pack`);
    expect(anon.status).toBe(401);
    expect(anon.headers.get('www-authenticate')).toMatch(/^Basic/);
    const dir = tmp();
    await expect(git(dir, 'clone', '--quiet', repoUrl('mock-token-wrong'), 'x')).rejects.toThrow();
    await git(dir, 'clone', '--quiet', repoUrl(), 'work');
    const work = join(dir, 'work');
    await git(work, 'config', 'user.email', 'a@example.invalid');
    await git(work, 'config', 'user.name', 'A');
    await git(work, 'commit', '--allow-empty', '-m', 'x', '--quiet');
    await expect(git(work, 'push', 'origin', 'HEAD:refs/heads/new')).rejects.toThrow();
    expect(mock.git?.branches('contoso/web-app').has('new')).toBe(false);
    // The attempt is in the write log; the clone is not.
    expect(mock.writeLog.list().length).toBeGreaterThan(0);
    expect(mock.writeLog.list().every((w) => w.url.includes('git-receive-pack'))).toBe(true);
  });

  it('answers 404 for a repo that is not in the scenario and 501 when started without git', async () => {
    const { url } = await startGit();
    const none = await fetch(`${url}/contoso/nope.git/info/refs?service=git-upload-pack`, { headers: { authorization: `Basic ${Buffer.from(`x:${TOKEN}`).toString('base64')}` } });
    expect(none.status).toBe(404);
    const plain = await start();
    cleanup.push(() => plain.mock.close());
    const base = await plain.mock.listen(0);
    const res = await fetch(`${base}/contoso/web-app.git/info/refs?service=git-upload-pack`, { headers: { authorization: `Basic ${Buffer.from(`x:${TOKEN}`).toString('base64')}` } });
    expect(res.status).toBe(501);
  });

  it('meets faults like any call: a 503 on a clone, and no rate-limit spend for git traffic', async () => {
    const { mock, repoUrl, get } = await startGit();
    const before = Number((await get('/user')).headers['x-ratelimit-used']);
    const dir = tmp();
    await git(dir, 'clone', '--quiet', repoUrl(), 'ok');
    expect(Number((await get('/user')).headers['x-ratelimit-used'])).toBe(before + 1);
    mock.faults.add({ kind: 'server-error', status: 503, times: 1 });
    await expect(git(dir, 'clone', '--quiet', repoUrl(), 'down')).rejects.toThrow(/503/);
    await git(dir, 'clone', '--quiet', repoUrl(), 'again');
  });

  it('a merge moves the base branch in the repo: fetch sees the merge commit, and the PR reads back merged', async () => {
    const { repoUrl, url } = await startGit();
    const dir = tmp();
    await git(dir, 'clone', '--quiet', repoUrl(), 'work');
    const work = join(dir, 'work');
    const before = await git(work, 'rev-parse', 'origin/main');
    const res = await json(`${url}/repos/contoso/web-app/pulls/103/merge`, { method: 'PUT', body: JSON.stringify({ merge_method: 'merge' }) });
    expect(res.status).toBe(200);
    await git(work, 'fetch', '--quiet', 'origin');
    expect(await git(work, 'rev-parse', 'origin/main')).toBe(res.body.sha);
    expect(await git(work, 'merge-base', '--is-ancestor', before, res.body.sha).then(() => 'yes')).toBe('yes');
    const pr = await json(`${url}/repos/contoso/web-app/pulls/103`);
    expect(pr.body).toMatchObject({ merged: true, merge_commit_sha: res.body.sha });
  });

  it('a PR whose branch conflicts with the base after another merge cannot be merged: 405, and it stays open', async () => {
    const scenario = defaultScenarioJson() as { repos: { name: string; prs: object[] }[] };
    const pr = (number: number, author: string): object => ({
      number, title: `Edit ${number}`, author, headRef: `edit/${number}`, createdAt: '2026-03-01T10:00:00Z', updatedAt: '2026-03-01T10:00:00Z',
      files: [{ filename: 'src/shared/same.ts', status: 'modified', additions: 3, deletions: 2 }],
    });
    scenario.repos[0]?.prs.push(pr(201, 'sofia-alvarez'), pr(202, 'jun-takeda'));
    const s = await start({ git: true, scenario });
    cleanup.push(() => s.mock.close());
    const url = await s.mock.listen(0);
    const first = await json(`${url}/repos/contoso/web-app/pulls/201/merge`, { method: 'PUT', body: '{}' });
    expect(first.status).toBe(200);
    const second = await json(`${url}/repos/contoso/web-app/pulls/202/merge`, { method: 'PUT', body: '{}' });
    expect(second.status).toBe(405);
    expect((await json(`${url}/repos/contoso/web-app/pulls/202`)).body).toMatchObject({ state: 'open', merged: false });
    expect(s.mock.writeLog.list().map((w) => w.status)).toEqual([200, 405]);
  });
});

describe('scenarios at runtime', () => {
  it('lists the scenarios and switches: new world, writes and faults start over', async () => {
    const { mock, get } = await start();
    await mock.app.inject({ method: 'POST', url: '/repos/contoso/web-app/issues/101/comments', headers: { authorization: `Bearer ${TOKEN}` }, payload: { body: 'x' } });
    mock.faults.add({ kind: 'server-error' });
    const list = (await mock.app.inject({ method: 'GET', url: '/__mock/scenario' })).json<any>();
    expect(list.name).toBe('default');
    expect(list.available).toEqual(expect.arrayContaining(['default', 'empty-org', 'large-queue', 'rate-limited', 'offline', 'token-expired']));
    const res = await mock.app.inject({ method: 'POST', url: '/__mock/scenario', payload: { name: 'empty-org' } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ name: 'empty-org' });
    expect(mock.writeLog.list()).toEqual([]);
    expect(mock.faults.list()).toEqual([]);
    expect((await get('/user/orgs')).status).toBe(200);
    expect(mock.world.name).toBe('empty-org');
  });

  it('serving the same name again puts the seed back, undoing writes', async () => {
    const { mock, get } = await start();
    await mock.app.inject({ method: 'PUT', url: '/repos/contoso/web-app/pulls/103/merge', headers: { authorization: `Bearer ${TOKEN}` }, payload: {} });
    expect((await get('/repos/contoso/web-app/pulls/103')).json<any>().merged).toBe(true);
    await mock.app.inject({ method: 'POST', url: '/__mock/scenario', payload: { name: 'default' } });
    expect((await get('/repos/contoso/web-app/pulls/103')).json<any>().merged).toBe(false);
  });

  it('takes an inline scenario, refuses an invalid one with every problem, and an unknown name with the list', async () => {
    const { mock } = await start();
    const inline = (await mock.app.inject({ method: 'GET', url: '/__mock/scenario' })).json<any>();
    expect(inline.name).toBe('default');
    const bad = await mock.app.inject({ method: 'POST', url: '/__mock/scenario', payload: { scenario: { name: 'x' } } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().problems.length).toBeGreaterThan(0);
    const unknown = await mock.app.inject({ method: 'POST', url: '/__mock/scenario', payload: { name: '../x' } });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().available).toContain('default');
    expect((await mock.app.inject({ method: 'POST', url: '/__mock/scenario', payload: {} })).statusCode).toBe(400);
    expect(mock.world.name).toBe('default');
  });

  it('the scenarios that carry faults start with them', async () => {
    const limited = await start({ scenario: (await import('@prdash/mock-shared')).loadScenario('rate-limited') });
    expect((await limited.get('/user')).status).toBe(403);
    const expired = await start({ scenario: (await import('@prdash/mock-shared')).loadScenario('token-expired') });
    expect((await expired.get('/user')).status).toBe(401);
  });

  it('empty-org has people and repos but nothing to review; large-queue has hundreds of PRs', async () => {
    const empty = await start({ scenario: (await import('@prdash/mock-shared')).loadScenario('empty-org') });
    const repos = (await empty.get('/orgs/contoso/repos')).json<any[]>();
    expect(repos.length).toBeGreaterThan(0);
    for (const r of repos) expect((await empty.get(`/repos/contoso/${r.name}/pulls?state=all`)).json<any[]>()).toEqual([]);
    const large = await start({ scenario: (await import('@prdash/mock-shared')).loadScenario('large-queue') });
    const total = (await Promise.all(['web-app', 'billing-api', 'jobs'].map(async (n) => (await large.get(`/repos/contoso/${n}/pulls?per_page=100&state=open`)).json<any[]>().length))).reduce((a, b) => a + b, 0);
    expect(total).toBeGreaterThanOrEqual(100);
  });
});

describe('faults at runtime', () => {
  it('adds, lists and clears faults over HTTP, as a dev session would', async () => {
    const { mock, get } = await start();
    const add = await mock.app.inject({ method: 'POST', url: '/__mock/faults', payload: { faults: ['latency:250', { kind: 'server-error', status: 502, times: 1 }] } });
    expect(add.statusCode).toBe(200);
    expect(add.json().faults).toHaveLength(2);
    expect((await get('/user')).status).toBe(502);
    expect((await get('/user')).status).toBe(200);
    expect((await mock.app.inject({ method: 'DELETE', url: '/__mock/faults' })).statusCode).toBe(204);
    expect(mock.faults.list()).toEqual([]);
  });

  it('refuses an unknown fault with the list of known ones', async () => {
    const { mock } = await start();
    const res = await mock.app.inject({ method: 'POST', url: '/__mock/faults', payload: { faults: ['nonsense'] } });
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toContain('offline');
    expect((await mock.app.inject({ method: 'POST', url: '/__mock/faults', payload: { faults: [{ kind: 'latency' }] } })).statusCode).toBe(400);
    expect((await mock.app.inject({ method: 'POST', url: '/__mock/faults', payload: { faults: [{ kind: 'offline', mode: 'sideways' }] } })).statusCode).toBe(400);
    expect((await mock.app.inject({ method: 'POST', url: '/__mock/faults', payload: {} })).statusCode).toBe(400);
  });
});

describe('offline', () => {
  it('reset: the connection is dropped before any answer, the control endpoints still answer, and clearing the fault ends it', async () => {
    const { mock } = await start();
    cleanup.push(() => mock.close());
    const url = await mock.listen(0);
    mock.faults.add({ kind: 'offline', mode: 'reset' });
    await expect(fetch(`${url}/user`, { headers: { authorization: `Bearer ${TOKEN}` } })).rejects.toMatchObject({ cause: { code: expect.stringMatching(/ECONNRESET|UND_ERR_SOCKET/) } });
    // Even without credentials: nothing answers when the network is down.
    await expect(fetch(`${url}/user`)).rejects.toThrow();
    expect((await fetch(`${url}/__mock/faults`)).status).toBe(200);
    await fetch(`${url}/__mock/faults`, { method: 'DELETE' });
    expect((await fetch(`${url}/user`, { headers: { authorization: `Bearer ${TOKEN}` } })).status).toBe(200);
  });

  it('reset works per request, from the header', async () => {
    const { mock } = await start();
    cleanup.push(() => mock.close());
    const url = await mock.listen(0);
    await expect(fetch(`${url}/user`, { headers: { authorization: `Bearer ${TOKEN}`, 'x-mock-fault': 'offline:reset' } })).rejects.toThrow();
    expect((await fetch(`${url}/user`, { headers: { authorization: `Bearer ${TOKEN}` } })).status).toBe(200);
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
    const { mock } = await start({ scenario: (await import('@prdash/mock-shared')).loadScenario('offline') });
    cleanup.push(() => mock.close());
    const url = await mock.listen(0);
    await expect(fetch(`${url}/user`, { headers: { authorization: `Bearer ${TOKEN}` } })).rejects.toThrow();
    await fetch(`${url}/__mock/scenario`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'default' }) });
    expect((await fetch(`${url}/user`, { headers: { authorization: `Bearer ${TOKEN}` } })).status).toBe(200);
  });
});
