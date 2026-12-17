import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { launcherEnv, repo } from './pm2-helpers.js';

// #212: a test must never depend on the power or network state of the machine it runs on. On a laptop on battery the worker
// logs "Paused on battery power" and holds every run, so the Saturday manual-review test, the PM2 pause test and the
// recovery test failed there and passed on AC. Two things keep that from coming back, and this file fails if either goes:
// the product code that builds the real reader is reachable only from the worker's launcher, and the test runner switches
// host reading off for every project and for the processes tests start.

const probes: string[] = [];
vi.mock('node:child_process', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:child_process')>();
  const execFile = ((cmd: string, args: readonly string[], ...rest: unknown[]) => {
    if (cmd === 'pmset' || cmd === 'route') {
      probes.push(cmd);
      const done = rest.find((r) => typeof r === 'function') as ((e: Error | null, out: { stdout: string; stderr: string }) => void) | undefined;
      done?.(null, { stdout: "Now drawing from 'Battery Power'\n -InternalBattery-0\t20%; discharging", stderr: '' });
      return undefined;
    }
    return (real.execFile as (...a: unknown[]) => unknown)(cmd, args, ...rest);
  }) as typeof real.execFile;
  // promisify(execFile) resolves with { stdout, stderr } through the real function's custom promisify symbol.
  (execFile as unknown as Record<symbol, unknown>)[Symbol.for('nodejs.util.promisify.custom')] = (cmd: string, args: readonly string[]) =>
    new Promise((resolve, reject) => execFile(cmd, args, (e: Error | null, out: unknown) => (e ? reject(e) : resolve(out))));
  return { ...real, execFile };
});

const { HOST_ENVIRONMENT_VAR, hostEnvironmentFrom } = await import('../environment.js');
const { createResourceGuard } = await import('../resource-guard.js');

const policy = () => Promise.resolve({ pauseOnBattery: true, pauseOnMetered: false, treatNetworkAsMetered: false });
// Paths are compared with '/' on every platform: on Windows join() gives '\\', and a filter written with '/' then matches nothing
// (the guard once listed environment.ts, its own definition, as a caller).
const slash = (path: string): string => path.replaceAll('\\', '/');

const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = slash(join(dir, name));
    if (name === 'node_modules' || name === 'dist') return [];
    return statSync(path).isDirectory() ? sources(path) : /\.ts$/.test(name) ? [path] : [];
  });

describe('no test reads the host’s power or network', () => {
  it('has host reading switched off in the test process, as vitest.config.ts sets it for every project', () => {
    expect(process.env[HOST_ENVIRONMENT_VAR]).toBe('none');
  });

  it('hands the PM2 and CLI processes a test starts the same setting, so the worker they run does not read the machine', () => {
    expect(launcherEnv(join('x', 'data'))[HOST_ENVIRONMENT_VAR]).toBe('none');
  });

  it('detects nothing on macOS while it is off, runs no pmset or route, and so holds nothing', async () => {
    const env = hostEnvironmentFrom({ [HOST_ENVIRONMENT_VAR]: 'none' }, 'darwin');
    expect(await env.power()).toEqual({ detected: false, onBattery: null, percent: null });
    expect(await env.network()).toMatchObject({ detected: false });
    expect(await createResourceGuard({ environment: env, policy, now: () => 0 }).check()).toEqual({ hold: null });
    expect(probes).toEqual([]);
  });

  it('is the only thing that stops it: with the switch off the same machine would hold every run on battery', async () => {
    const guard = createResourceGuard({ environment: hostEnvironmentFrom({}, 'darwin'), policy, now: () => 0 });
    expect(await guard.check()).toMatchObject({ hold: 'battery' });
    expect(probes).toContain('pmset');
  });

  it('builds the real reader only in the worker launchers (the worker, and foreground mode that runs it): no section, composition or test helper can reach the host by default', () => {
    const callers = sources(join(repo, 'server/src'))
      .filter((f) => !/\/test\/|\.test\.ts$/.test(f) && !f.endsWith('/service/environment.ts'))
      .filter((f) => {
        const text = readFileSync(f, 'utf8').replace(/^\s*\/\/.*$/gm, '');
        // settings' own detectEnvironment() (time zone and locale) is a different function: only the one from environment.js counts
        const fromEnvironment = /import\s*\{[^}]*\bdetectEnvironment\b[^}]*\}\s*from\s*'[^']*\/environment\.js'/.test(text);
        return /\b(?:hostEnvironmentFrom|createMacEnvironment)\(/.test(text) || (fromEnvironment && /\bdetectEnvironment\(/.test(text));
      })
      .map((f) => slash(relative(repo, f)));
    expect(callers).toEqual(['server/src/bin/foreground.ts', 'server/src/bin/worker.ts']);
  });
});
