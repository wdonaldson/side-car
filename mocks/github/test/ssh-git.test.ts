import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { loadScenario, sshAvailability } from '@prdash/mock-shared';
import { afterEach, describe, expect, it } from 'vitest';
import { start } from './helpers.js';

// T015 (#144): the mock also serves its git repos over SSH, as GitHub does for `git@github.com:org/repo.git`. A real
// sshd on loopback; skipped, with the reason shown, on a machine that has none (a Windows runner).
const here = sshAvailability();
const suite = here.ok ? describe : describe.skip;
if (!here.ok) console.warn(`mock-github ssh tests skipped: ${here.reason}`);

const run = promisify(execFile);
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
const git = async (cwd: string, env: Record<string, string>, ...args: string[]): Promise<string> => (await run('git', args, { cwd, env: { ...ENV, ...env } })).stdout.trim();

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanup.length > 0) await cleanup.pop()?.();
});
const tmp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'prdash-gh-ssh-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
};

suite('git over SSH', { timeout: 60_000 }, () => {
  it('clones a repo over ssh, and the PR head and base shas are real commits in it', async () => {
    const { mock, get } = await start({ git: true, ssh: true });
    cleanup.push(() => mock.close());
    const ssh = mock.ssh;
    if (ssh === undefined) throw new Error('ssh was asked for');
    const dir = tmp();
    await git(dir, ssh.env(), 'clone', '--quiet', ssh.url('/contoso/web-app.git'), 'work');
    const pr = (await get('/repos/contoso/web-app/pulls/101')).json<{ head: { ref: string; sha: string }; base: { sha: string } }>();
    expect(await git(join(dir, 'work'), {}, 'rev-parse', `origin/${pr.head.ref}`)).toBe(pr.head.sha);
  });

  it('answers to the name a git client uses without a port: org/repo.git, and without .git', async () => {
    const { mock } = await start({ git: true, ssh: true });
    cleanup.push(() => mock.close());
    const ssh = mock.ssh;
    if (ssh === undefined) throw new Error('ssh was asked for');
    const dir = tmp();
    for (const path of ['/contoso/web-app', 'contoso/web-app.git']) {
      expect(await git(dir, ssh.env(), 'ls-remote', ssh.url(path))).toMatch(/refs\/heads\//);
    }
  });

  it('never accepts a push', async () => {
    const { mock } = await start({ git: true, ssh: true });
    cleanup.push(() => mock.close());
    const ssh = mock.ssh;
    if (ssh === undefined) throw new Error('ssh was asked for');
    const dir = tmp();
    await git(dir, ssh.env(), 'clone', '--quiet', ssh.url('/contoso/web-app.git'), 'work');
    const id = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' };
    await git(join(dir, 'work'), id, 'commit', '--quiet', '--allow-empty', '-m', 'x');
    await expect(git(join(dir, 'work'), { ...ssh.env(), ...id }, 'push', 'origin', 'HEAD:refs/heads/mine')).rejects.toThrow(/read-only/);
  });

  it('follows the scenario when it is switched: the old repos are gone from disk, and the new ones are served', async () => {
    const { mock } = await start({ git: true, ssh: true });
    cleanup.push(() => mock.close());
    const ssh = mock.ssh;
    if (ssh === undefined) throw new Error('ssh was asked for');
    const dir = tmp();
    const old = mock.git?.dir;
    expect(await git(dir, ssh.env(), 'ls-remote', ssh.url('/contoso/web-app.git'))).toMatch(/refs\/heads\//);
    mock.loadScenario(loadScenario('empty-org'));
    expect(mock.git?.dir).not.toBe(old); // a stale route would point at the disposed store and fail
    expect(await git(dir, ssh.env(), 'ls-remote', ssh.url('/contoso/web-app.git'))).toMatch(/refs\/heads\//);
    await expect(git(dir, ssh.env(), 'ls-remote', ssh.url('/contoso/nothing.git'))).rejects.toThrow(/No repository for/);
  });

  it('needs git: true, and says so', async () => {
    await expect(start({ ssh: true })).rejects.toThrow(/ssh: true needs git: true/);
  });
});
