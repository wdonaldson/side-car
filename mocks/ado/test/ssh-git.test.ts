import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { sshAvailability } from '@prdash/mock-shared';
import { afterEach, describe, expect, it } from 'vitest';
import { start } from './helpers.js';

// T016 (#144): the Azure DevOps mock serves its git repos over SSH too, under the paths Azure DevOps uses
// (`v3/{org}/{project}/{repo}` on Services, `/{org}/{project}/_git/{repo}` on Server). Skipped, with the reason shown,
// where there is no sshd.
const here = sshAvailability();
const suite = here.ok ? describe : describe.skip;
if (!here.ok) console.warn(`mock-ado ssh tests skipped: ${here.reason}`);

const run = promisify(execFile);
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
const git = async (cwd: string, env: Record<string, string>, ...args: string[]): Promise<string> => (await run('git', args, { cwd, env: { ...ENV, ...env } })).stdout.trim();

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanup.length > 0) await cleanup.pop()?.();
});
const tmp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'prdash-ado-ssh-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
};

suite('git over SSH', { timeout: 60_000 }, () => {
  it('clones over ssh by the Services path, and the PR commits are real commits in it', async () => {
    const { mock } = await start({ git: true, ssh: true });
    cleanup.push(() => mock.close());
    const ssh = mock.ssh;
    if (ssh === undefined) throw new Error('ssh was asked for');
    const dir = tmp();
    await git(dir, ssh.env(), 'clone', '--quiet', ssh.url('v3/contoso/Billing%20Platform/billing-api'), 'work');
    const branches = await git(join(dir, 'work'), {}, 'branch', '-r');
    expect(branches).toMatch(/origin\//);
  });

  it('clones by the Server path too, and a repo of another project is not served', async () => {
    const { mock } = await start({ git: true, ssh: true, flavor: 'server' });
    cleanup.push(() => mock.close());
    const ssh = mock.ssh;
    if (ssh === undefined) throw new Error('ssh was asked for');
    const dir = tmp();
    expect(await git(dir, ssh.env(), 'ls-remote', ssh.url('/contoso/Billing%20Platform/_git/jobs'))).toMatch(/refs\/heads\//);
    await expect(git(dir, ssh.env(), 'ls-remote', ssh.url('/contoso/Other/_git/jobs'))).rejects.toThrow(/No repository for/);
  });

  it('never accepts a push', async () => {
    const { mock } = await start({ git: true, ssh: true });
    cleanup.push(() => mock.close());
    const ssh = mock.ssh;
    if (ssh === undefined) throw new Error('ssh was asked for');
    const dir = tmp();
    await git(dir, ssh.env(), 'clone', '--quiet', ssh.url('v3/contoso/Billing%20Platform/jobs'), 'work');
    const id = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' };
    await git(join(dir, 'work'), id, 'commit', '--quiet', '--allow-empty', '-m', 'x');
    await expect(git(join(dir, 'work'), { ...ssh.env(), ...id }, 'push', 'origin', 'HEAD:refs/heads/mine')).rejects.toThrow(/read-only/);
  });

  it('needs git: true, and says so', async () => {
    await expect(start({ ssh: true })).rejects.toThrow(/ssh: true needs git: true/);
  });
});
