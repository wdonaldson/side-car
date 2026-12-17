import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSshKey, dirNameOf, openGitStore, sshAvailability, startSshGit, type GitStore, type SshGit } from '../src/index.js';

// Git over SSH for the mocks (#144, T015): a real sshd on loopback serving the mock's bare repos, read-only. These tests
// skip, with the reason in the output, on a machine with no OpenSSH server (a Windows runner).
const here = sshAvailability();
const suite = here.ok ? describe : describe.skip;
if (!here.ok) console.warn(`mocks/shared ssh-git tests skipped: ${here.reason}`);

const repo = {
  id: 'contoso/web-app',
  defaultBranch: 'main',
  files: { 'README.md': '# web-app\n' },
  branches: [{ name: 'feature/a', changes: [{ path: 'src/a.ts', status: 'added' as const, additions: 3 }] }],
};

const run = (args: string[], env: Record<string, string>, cwd?: string) =>
  spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0', ...env } });

suite('git over ssh', () => {
  let store: GitStore;
  let ssh: SshGit;
  let work: string;
  beforeAll(async () => {
    store = openGitStore([repo]);
    ssh = await startSshGit({ routes: new Map([['/contoso/web-app.git', store.repoDir(repo.id)]]) });
    work = mkdtempSync(join(tmpdir(), 'prdash-ssh-test-'));
  }, 30_000);
  afterAll(async () => {
    await ssh.close();
    store.dispose();
    rmSync(work, { recursive: true, force: true });
  });

  it('clones a repo over ssh with the accepted key, and the history is the store\'s', () => {
    const into = join(work, 'clone');
    const r = run(['clone', '-q', ssh.url('/contoso/web-app.git'), into], ssh.env());
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    const log = run(['-C', into, 'branch', '-r', '--list', 'origin/feature/a'], {});
    expect(log.stdout).toContain('origin/feature/a');
    expect(readFileSync(join(into, 'README.md'), 'utf8')).toBe('# web-app\n');
  });

  it('fetches over ssh with protocol v2 (GIT_PROTOCOL is accepted)', () => {
    const r = run(['-c', 'protocol.version=2', 'ls-remote', ssh.url('/contoso/web-app.git')], ssh.env());
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/refs\/heads\/feature\/a/);
  });

  it('refuses a key the server does not know', () => {
    const other = createSshKey(join(work, 'other'));
    const r = run(['ls-remote', ssh.url('/contoso/web-app.git')], { GIT_SSH_COMMAND: ssh.sshCommandWith(other.privateKeyPath) });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/Permission denied \(publickey\)/);
  });

  it('accepts a key once it is authorized', () => {
    const other = createSshKey(join(work, 'second'));
    ssh.authorize(other.publicKey);
    const r = run(['ls-remote', ssh.url('/contoso/web-app.git')], { GIT_SSH_COMMAND: ssh.sshCommandWith(other.privateKeyPath) });
    expect(r.status).toBe(0);
  });

  it('refuses a host whose key is not the one in known_hosts', () => {
    const wrong = join(work, 'known_hosts_wrong');
    const other = createSshKey(join(work, 'impostor'));
    writeFileSync(wrong, `[127.0.0.1]:${ssh.port} ${other.publicKey.split(' ').slice(0, 2).join(' ')}\n`);
    const cmd = ssh.sshCommand.replace(ssh.knownHostsPath, wrong);
    const r = run(['ls-remote', ssh.url('/contoso/web-app.git')], { GIT_SSH_COMMAND: cmd });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/Host key verification failed/);
  });

  it('is read-only: a push is refused and the repo does not change', () => {
    const into = join(work, 'push');
    expect(run(['clone', '-q', ssh.url('/contoso/web-app.git'), into], ssh.env()).status).toBe(0);
    const env = { ...ssh.env(), GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' };
    run(['-C', into, 'commit', '-q', '--allow-empty', '-m', 'x'], env);
    const before = run(['-C', store.repoDir(repo.id), 'rev-parse', 'HEAD'], {}).stdout;
    const r = run(['-C', into, 'push', 'origin', 'HEAD:refs/heads/new'], env);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/read-only/);
    expect(run(['-C', store.repoDir(repo.id), 'rev-parse', 'HEAD'], {}).stdout).toBe(before);
    expect(run(['-C', store.repoDir(repo.id), 'branch', '--list', 'new'], {}).stdout).toBe('');
  });

  it('says so when the path is not a repo it serves, and serves only what the routes name', () => {
    const r = run(['ls-remote', ssh.url('/contoso/missing.git')], ssh.env());
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/No repository for: git-upload-pack '\/contoso\/missing\.git'/);
    const traversal = run(['ls-remote', ssh.url('/contoso/../../etc.git')], ssh.env());
    expect(traversal.status).not.toBe(0);
  });

  it('serves a new set of routes on the next connection, without a restart', () => {
    ssh.setRoutes(new Map([['/other/name.git', store.repoDir(repo.id)]]));
    expect(run(['ls-remote', ssh.url('/contoso/web-app.git')], ssh.env()).status).not.toBe(0);
    expect(run(['ls-remote', ssh.url('/other/name.git')], ssh.env()).status).toBe(0);
    expect(dirNameOf(repo.id)).toBe('contoso__web-app.git');
  });
});

describe('startSshGit with no OpenSSH server', () => {
  it('says why, by name, instead of hanging', async () => {
    await expect(startSshGit({ sshd: '/nonexistent/sshd' })).rejects.toThrow(/sshd|OpenSSH/i);
  });
});
