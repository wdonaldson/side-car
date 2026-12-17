import { Secret, memoryDestination } from '@prdash/core';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { installAskpass } from '../src/sections/credentials/adapters/askpass/askpass.js';
import { apiTokenAccess, sshAgentAccess, sshKeyAccess } from '../src/sections/credentials/adapters/git-access.js';
import { probeGit } from '../src/sections/credentials/adapters/git-probe.js';
import { createRunTool, type RunTool, type RunToolRequest } from '../src/sections/credentials/adapters/run-tool.js';

// F12 T010 (AC-F12-1.1): the git probe against real git. The HTTPS cases run a real `git` against the mock GitHub's smart-HTTP
// endpoint with a PAT; the ssh cases run a real `git` with a fake `ssh` that checks the arguments git gives it (the key path,
// the options) and serves a local bare repository. Everything secret-shaped here is fake.

const TOKEN = 'mock-token-priya';
let dir = '';
let askpass = '';
let bare = '';
let fakeBin = '';
const open: MockGithub[] = [];

const GIT_ENV = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
const sh = (cwd: string, args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...GIT_ENV, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' } });

/** The app's `run-tool`, with PATH starting at the fake `ssh` and every call recorded. */
function recording(fakePath: boolean): { run: RunTool; calls: RunToolRequest[] } {
  const real = createRunTool({ env: { PATH: `${fakePath ? `${fakeBin}:` : ''}${process.env['PATH'] ?? ''}`, HOME: dir, SSH_AUTH_SOCK: '/tmp/fake-agent.sock' } });
  const calls: RunToolRequest[] = [];
  return { run: (req) => (calls.push(req), real(req)), calls };
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'prdash-cred-git-'));
  askpass = await installAskpass(join(dir, 'askpass'));
  // A local bare repository with one branch, which the fake ssh serves.
  const work = join(dir, 'work');
  bare = join(dir, 'repo.git');
  mkdirSync(work);
  sh(work, ['init', '--quiet', '-b', 'main']);
  writeFileSync(join(work, 'README.md'), 'fixture\n');
  sh(work, ['add', '.']);
  sh(work, ['commit', '--quiet', '-m', 'fixture']);
  sh(dir, ['clone', '--quiet', '--bare', work, bare]);
  // The fake ssh: records its arguments and environment, enforces the key and the options, then serves `git-upload-pack`.
  fakeBin = join(dir, 'bin');
  mkdirSync(fakeBin);
  const ssh = join(fakeBin, 'ssh');
  writeFileSync(
    ssh,
    `#!/usr/bin/env node
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(join(dir, 'ssh.log'))}, JSON.stringify({ args, agent: process.env.SSH_AUTH_SOCK ?? null }) + '\\n');
const opt = (name) => args.some((a, i) => a === '-o' && args[i + 1] === name);
const keyAt = args.indexOf('-i');
const key = keyAt === -1 ? null : args[keyAt + 1];
if (!opt('BatchMode=yes')) { process.stderr.write('fake ssh: BatchMode was not set'); process.exit(255); }
if (key !== null) {
  if (!opt('IdentitiesOnly=yes')) { process.stderr.write('fake ssh: IdentitiesOnly was not set'); process.exit(255); }
  if (!fs.existsSync(key) || !fs.readFileSync(key, 'utf8').includes('ACCEPTED')) { process.stderr.write('git@host: Permission denied (publickey).'); process.exit(255); }
} else if (!opt('IdentitiesOnly=no') || !process.env.SSH_AUTH_SOCK) { process.stderr.write('git@host: Permission denied (publickey).'); process.exit(255); }
const command = args[args.length - 1];
const m = /^git-upload-pack '(.*)'$/.exec(command);
if (!m) { process.stderr.write('fake ssh: unexpected command'); process.exit(255); }
const child = spawn('git', ['upload-pack', ${JSON.stringify(bare)}], { stdio: 'inherit' });
child.on('exit', (code) => process.exit(code ?? 1));
`,
  );
  chmodSync(ssh, 0o755);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(async () => {
  while (open.length > 0) await open.pop()?.close();
});

const sshCalls = (): { args: string[]; agent: string | null }[] => {
  try {
    return readFileSync(join(dir, 'ssh.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { args: string[]; agent: string | null });
  } catch {
    return [];
  }
};

async function mock(): Promise<{ url: string; repo: string }> {
  const m = await createMockGithub({ scenario: loadScenario('default'), logDestination: memoryDestination(), git: true });
  open.push(m);
  const url = await m.listen(0);
  return { url, repo: `${url}/contoso/web-app.git` };
}

describe('HTTPS with the API credential, against the mock GitHub', { timeout: 60_000 }, () => {
  it('reads the repository with a PAT given only through the environment', async () => {
    const { repo } = await mock();
    const { run, calls } = recording(false);
    const r = await probeGit(run, { url: repo, access: apiTokenAccess(new Secret(TOKEN), 'github', askpass) });
    expect(r).toMatchObject({ ok: true });
    expect(r.ok && r.heads).toBeGreaterThan(0);
    // The token was in no argument, and the remote had no user name or password in it.
    expect(JSON.stringify(calls.map((c) => [c.tool, c.args]))).not.toContain(TOKEN);
    expect(calls[0]?.args).toEqual(['-c', 'credential.helper=', 'ls-remote', '--heads', '--', repo]);
  });

  it('is told the credential is wrong when the token is not one the remote knows', async () => {
    const { repo } = await mock();
    const r = await probeGit(recording(false).run, { url: repo, access: apiTokenAccess(new Secret('mock-token-nobody'), 'github', askpass) });
    expect(r).toEqual({ ok: false, reason: 'rejected', detail: 'The remote did not accept this credential.' });
  });

  it('says the remote cannot be reached when nothing is listening', async () => {
    const m = await mock();
    const url = m.url;
    await open.pop()?.close();
    const r = await probeGit(recording(false).run, { url: `${url}/contoso/web-app.git`, access: apiTokenAccess(new Secret(TOKEN), 'github', askpass), timeoutMs: 15_000 });
    expect(r).toMatchObject({ ok: false, reason: 'unreachable' });
  });

  it('refuses a remote that carries a user name or password, without starting git', async () => {
    const { run, calls } = recording(false);
    const r = await probeGit(run, { url: `https://x-access-token:${TOKEN}@github.com/contoso/api.git`, access: apiTokenAccess(new Secret(TOKEN), 'github', askpass) });
    expect(r).toMatchObject({ ok: false, reason: 'refused-url' });
    expect(JSON.stringify(r)).not.toContain(TOKEN);
    expect(calls).toEqual([]);
  });

  it('never lets the token reach anything the probe returns', async () => {
    const { repo } = await mock();
    const good = await probeGit(recording(false).run, { url: repo, access: apiTokenAccess(new Secret(TOKEN), 'github', askpass) });
    const bad = await probeGit(recording(false).run, { url: repo, access: apiTokenAccess(new Secret('mock-token-nobody'), 'github', askpass) });
    expect(JSON.stringify([good, bad])).not.toMatch(/mock-token/);
  });
});

describe('ssh, with a fake ssh that serves a local bare repository', { timeout: 60_000 }, () => {
  const keyFile = (name: string, body: string): string => {
    const path = join(dir, name);
    writeFileSync(path, body, { mode: 0o600 });
    return path;
  };
  const URL_ = 'ssh://git@git.contoso.example/contoso/ledger.git';

  it('reads with an ssh key file: the key path and the options reach ssh, and nothing asks a question', async () => {
    const key = keyFile('good-key', 'ACCEPTED fake key\n');
    const r = await probeGit(recording(true).run, { url: URL_, access: sshKeyAccess(key), keyPath: key });
    expect(r).toMatchObject({ ok: true });
    const last = sshCalls().at(-1);
    expect(last?.args).toEqual(expect.arrayContaining(['-i', key, '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new']));
  });

  it('says the key was refused for a key the server does not accept', async () => {
    const key = keyFile('bad-key', 'rejected fake key\n');
    const r = await probeGit(recording(true).run, { url: URL_, access: sshKeyAccess(key), keyPath: key });
    expect(r).toEqual({ ok: false, reason: 'rejected', detail: 'The remote did not accept this credential.' });
  });

  it('says to use ssh-agent when the refused key is passphrase-protected', async () => {
    const magic = Buffer.from('openssh-key-v1\u0000', 'latin1');
    const len = Buffer.alloc(4);
    len.writeUInt32BE('aes256-ctr'.length);
    const body = Buffer.concat([magic, len, Buffer.from('aes256-ctr', 'latin1'), Buffer.alloc(40)]).toString('base64');
    const key = keyFile('locked-key', `-----BEGIN OPENSSH PRIVATE KEY-----\n${body}\n-----END OPENSSH PRIVATE KEY-----\n`);
    const r = await probeGit(recording(true).run, { url: URL_, access: sshKeyAccess(key), keyPath: key });
    expect(r).toEqual({ ok: false, reason: 'passphrase', detail: 'This key has a passphrase. Add it to ssh-agent with ssh-add.' });
  });

  it('reads through the agent: the socket reaches ssh from the app’s environment, and any key may be offered', async () => {
    const r = await probeGit(recording(true).run, { url: URL_, access: sshAgentAccess() });
    expect(r).toMatchObject({ ok: true });
    const last = sshCalls().at(-1);
    expect(last?.agent).toBe('/tmp/fake-agent.sock');
    expect(last?.args).toEqual(expect.arrayContaining(['IdentitiesOnly=no', 'BatchMode=yes']));
    expect(last?.args).not.toContain('-i');
  });
});
