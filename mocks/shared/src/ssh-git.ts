import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir, userInfo } from 'node:os';
import { delimiter, join } from 'node:path';

/**
 * Git over SSH for the mocks (ADR-0022, #144): a real OpenSSH server on loopback, so `git clone ssh://...` runs the
 * client's own `ssh` against a host key, a key it must be given, and a repo it can only read. Nothing is implemented
 * here: the system's `sshd` runs unprivileged, with its own host key and one forced command that serves the mock's
 * bare repos through `git upload-pack`, so the transport is the one a real server speaks. A push (`git-receive-pack`)
 * is refused, as it is on the HTTP side.
 *
 * It needs an `sshd` binary. Where there is none (a Windows runner, a container without OpenSSH), `startSshGit`
 * throws `SshUnavailableError` and `sshAvailability()` says why, so a test can skip with the reason in the output.
 */

export class SshUnavailableError extends Error {
  override readonly name = 'SshUnavailableError';
}

export interface SshGitOptions {
  /** The `sshd` to run. Default: the first of `sshd` on the PATH, `/usr/sbin/sshd`, `/usr/local/sbin/sshd`, `/opt/homebrew/sbin/sshd`. */
  sshd?: string;
  /** Where its files go (host key, client key, config, routes). Default: a new temp dir, removed on close. */
  dir?: string;
  /** The routes it starts with: the path a client asks for, mapped to the bare repo's directory. See `setRoutes`. */
  routes?: ReadonlyMap<string, string>;
}

export interface SshGit {
  readonly host: string;
  readonly port: number;
  /** The login name: sshd runs as you and can only let you in. Real servers use `git`; a connector builds its URL from this. */
  readonly user: string;
  /** The client key the server accepts. */
  readonly privateKeyPath: string;
  readonly publicKey: string;
  /** A known_hosts file holding this server's host key: with it a client verifies the host as it would a real one. */
  readonly knownHostsPath: string;
  /** What to set `GIT_SSH_COMMAND` to so `git` uses the accepted key, verifies the host key and never prompts. */
  readonly sshCommand: string;
  /** `{ GIT_SSH_COMMAND }`, to merge into the environment of a git process. */
  env(): { GIT_SSH_COMMAND: string };
  /** `ssh://user@127.0.0.1:port/<path>`: the form that carries a port. A path with a leading slash is used as given. */
  url(path: string): string;
  /** The same command with another key, for a test that proves a key the server does not know is refused. */
  sshCommandWith(privateKeyPath: string): string;
  /** Accepts one more public key (a line from a `.pub` file). */
  authorize(publicKey: string): void;
  /** Replaces what the server serves: each path a client may ask for (`/org/name.git`), mapped to its bare repo directory. Takes effect on the next connection. */
  setRoutes(routes: ReadonlyMap<string, string>): void;
  close(): Promise<void>;
}

const CANDIDATES = ['/usr/sbin/sshd', '/usr/local/sbin/sshd', '/opt/homebrew/sbin/sshd'];

function onPath(name: string): string | undefined {
  for (const d of (process.env['PATH'] ?? '').split(delimiter)) {
    const p = join(d, name);
    if (d !== '' && existsSync(p)) return p;
  }
  return undefined;
}

/** The `sshd` this machine has, if any. A Windows machine has none that can run like this. */
export function findSshd(): string | undefined {
  if (process.platform === 'win32') return undefined;
  return [onPath('sshd'), ...CANDIDATES].find((p) => p !== undefined && existsSync(p));
}

/** Whether `startSshGit` can run here, and if not, why: for a test's skip message. */
export function sshAvailability(): { ok: true } | { ok: false; reason: string } {
  if (process.platform === 'win32') return { ok: false, reason: 'no OpenSSH server is run on Windows' };
  if (findSshd() === undefined) return { ok: false, reason: 'no sshd binary (OpenSSH server) was found' };
  if (onPath('ssh-keygen') === undefined) return { ok: false, reason: 'no ssh-keygen (OpenSSH client) was found' };
  if (onPath('git') === undefined) return { ok: false, reason: 'no git was found' };
  return { ok: true };
}

const quote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;

/** Writes a key pair with the system's ssh-keygen. */
export function createSshKey(path: string): { privateKeyPath: string; publicKey: string } {
  const r = spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'mock', '-f', path], { encoding: 'utf8' });
  if (r.status !== 0) throw new SshUnavailableError(`ssh-keygen failed: ${(r.stderr || String(r.error)).trim()}`);
  return { privateKeyPath: path, publicKey: readFileSync(`${path}.pub`, 'utf8').trim() };
}

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
  });

/** A route is one line `path<TAB>dir`: neither may hold a tab, a newline, a quote or a backslash. */
const routeLine = (path: string, dir: string): string | undefined =>
  /[\t\r\n'\\]/.test(path) || /[\t\r\n]/.test(dir) ? undefined : `${path}\t${dir}`;

function waitListening(child: ChildProcess, stderr: () => string, ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => done(new SshUnavailableError(`sshd did not start within ${ms} ms: ${stderr().trim().slice(-400)}`)), ms);
    const done = (e?: Error): void => {
      clearTimeout(timer);
      child.off('exit', onExit);
      child.stderr?.off('data', onData);
      if (e === undefined) resolve();
      else reject(e);
    };
    const onExit = (): void => done(new SshUnavailableError(`sshd exited at start: ${stderr().trim().slice(-400)}`));
    const onData = (): void => {
      if (/Server listening on/.test(stderr())) done();
    };
    child.once('exit', onExit);
    child.stderr?.on('data', onData);
    onData();
  });
}

export async function startSshGit(options: SshGitOptions = {}): Promise<SshGit> {
  const sshd = options.sshd ?? findSshd();
  const why = sshAvailability();
  if (sshd === undefined || !why.ok) throw new SshUnavailableError(why.ok ? 'no sshd binary (OpenSSH server) was found' : why.reason);
  if (!existsSync(sshd)) throw new SshUnavailableError(`${sshd} does not exist`);
  const git = onPath('git') ?? 'git';
  const owned = options.dir === undefined;
  const dir = options.dir ?? mkdtempSync(join(tmpdir(), 'prdash-mock-ssh-'));
  const user = userInfo().username;
  createSshKey(join(dir, 'host'));
  const client = createSshKey(join(dir, 'client'));
  const authorized = join(dir, 'authorized_keys');
  const routesPath = join(dir, 'routes');
  const script = join(dir, 'serve.sh');
  writeFileSync(authorized, `${client.publicKey}\n`);

  const writeRoutes = (routes: ReadonlyMap<string, string>): void => {
    const lines: string[] = [];
    for (const [path, repoDir] of routes) {
      const l = routeLine(path, repoDir);
      if (l !== undefined) lines.push(l);
    }
    writeFileSync(routesPath, lines.length === 0 ? '' : `${lines.join('\n')}\n`);
  };
  writeRoutes(options.routes ?? new Map());

  // The one command every login runs: upload-pack for a route it knows, an error for anything else, no push.
  writeFileSync(
    script,
    [
      '#!/bin/sh',
      `routes=${quote(routesPath)}`,
      'cmd="$SSH_ORIGINAL_COMMAND"',
      'tab=$(printf \'\\t\')',
      'case "$cmd" in',
      '  "git-receive-pack "*) echo "This mock serves git read-only: a push is not accepted." >&2; exit 1 ;;',
      'esac',
      '# the routes come in on fd 3: git must read the client from stdin',
      'while IFS="$tab" read -r path dir <&3; do',
      '  if [ "git-upload-pack \'$path\'" = "$cmd" ]; then',
      `    GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 exec ${quote(git)} upload-pack "$dir"`,
      '  fi',
      'done 3< "$routes"',
      'echo "No repository for: $cmd" >&2',
      'exit 1',
      '',
    ].join('\n'),
  );
  chmodSync(script, 0o755);

  let child: ChildProcess | undefined;
  let port = 0;
  let stderr = '';
  for (let attempt = 0; attempt < 3 && child === undefined; attempt++) {
    port = await freePort();
    writeFileSync(
      join(dir, 'sshd_config'),
      [
        `Port ${port}`,
        'ListenAddress 127.0.0.1',
        `HostKey ${join(dir, 'host')}`,
        `PidFile ${join(dir, 'sshd.pid')}`,
        `AuthorizedKeysFile ${authorized}`,
        'PubkeyAuthentication yes',
        'PasswordAuthentication no',
        'KbdInteractiveAuthentication no',
        'UsePAM no',
        'StrictModes no',
        'PermitTTY no',
        'AllowTcpForwarding no',
        'X11Forwarding no',
        'AcceptEnv GIT_PROTOCOL',
        'LogLevel ERROR',
        `ForceCommand ${script}`,
        '',
      ].join('\n'),
    );
    stderr = '';
    const c = spawn(sshd, ['-D', '-e', '-f', join(dir, 'sshd_config'), '-o', 'LogLevel=VERBOSE'], { stdio: ['ignore', 'ignore', 'pipe'] });
    c.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    c.on('error', (e) => (stderr += String(e)));
    try {
      await waitListening(c, () => stderr, 10_000);
      child = c;
    } catch (e) {
      c.kill('SIGKILL');
      // Another process took the port between the probe and sshd: try a new one. Any other failure is final.
      if (attempt === 2 || !/Address already in use|Cannot bind/i.test(stderr)) {
        if (owned) rmSync(dir, { recursive: true, force: true });
        throw e;
      }
    }
  }
  if (child === undefined) throw new SshUnavailableError('sshd did not start');
  const running = child;

  const hostLine = readFileSync(`${join(dir, 'host')}.pub`, 'utf8').trim().split(/\s+/).slice(0, 2).join(' ');
  const knownHostsPath = join(dir, 'known_hosts');
  writeFileSync(knownHostsPath, `[127.0.0.1]:${port} ${hostLine}\n`);
  const sshCommandWith = (key: string): string =>
    ['ssh', '-i', quote(key), '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-o', `UserKnownHostsFile=${quote(knownHostsPath)}`, '-o', 'StrictHostKeyChecking=yes', '-o', 'GlobalKnownHostsFile=/dev/null'].join(' ');
  const sshCommand = sshCommandWith(client.privateKeyPath);

  return {
    host: '127.0.0.1',
    port,
    user,
    privateKeyPath: client.privateKeyPath,
    publicKey: client.publicKey,
    knownHostsPath,
    sshCommand,
    env: () => ({ GIT_SSH_COMMAND: sshCommand }),
    url: (path) => `ssh://${user}@127.0.0.1:${port}${path.startsWith('/') ? '' : '/'}${path}`,
    sshCommandWith,
    authorize: (publicKey) => appendFileSync(authorized, `${publicKey.trim()}\n`),
    setRoutes: writeRoutes,
    async close() {
      if (running.exitCode === null && running.signalCode === null) {
        const gone = new Promise<void>((resolve) => running.once('exit', () => resolve()));
        running.kill('SIGTERM');
        await Promise.race([gone, new Promise<void>((r) => setTimeout(r, 3000))]);
        if (running.exitCode === null && running.signalCode === null) running.kill('SIGKILL');
      }
      if (owned) rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** The routes for a git store: every repo, under each path a client may ask for it by (`aliases` lists them for a repo id). */
export function sshRoutes(store: { readonly repos: readonly { readonly id: string }[]; repoDir(id: string): string }, aliases: (repoId: string) => readonly string[]): Map<string, string> {
  const routes = new Map<string, string>();
  for (const r of store.repos) for (const a of aliases(r.id)) routes.set(a, store.repoDir(r.id));
  return routes;
}
