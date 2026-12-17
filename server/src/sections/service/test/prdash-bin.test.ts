import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';
import { launcherEnv, repo, scaled } from './pm2-helpers.js';

// `prdash` runs by name from a clone (ADR-0020, T077): the server workspace's `bin` entry is linked into
// node_modules/.bin, so `npx prdash status` works from the repository root and from any folder under it. Only read-only
// commands run here (status, version, a refused one): nothing starts PM2.

const exec = promisify(execFile);
const win = process.platform === 'win32';
const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const scratch = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'prdash-bin-'));
  dirs.push(d);
  return d;
};
const npxPrdash = (cwd: string, env: Record<string, string>, ...args: string[]) =>
  exec(win ? 'npx.cmd' : 'npx', ['--no-install', 'prdash', ...args], { cwd, env, timeout: scaled(60_000), shell: win });

describe('prdash by name', () => {
  it('is declared as the server workspace\'s bin, so npm links it for a clone', () => {
    const pkg = JSON.parse(readFileSync(join(repo, 'server/package.json'), 'utf8')) as { bin?: Record<string, string> };
    expect(pkg.bin).toEqual({ prdash: './bin/prdash.mjs' });
  });

  it('`npx prdash status` works from the repository root, on an empty data dir', async () => {
    const dir = scratch();
    const { stdout } = await npxPrdash(repo, launcherEnv(dir), 'status');
    expect(stdout).toMatch(/service\s+stopped/i);
    expect(stdout).toMatch(/worker\s+stopped/i);
  }, scaled(60_000));

  it('works from a folder under the repository too, and `version` prints the version', async () => {
    const { stdout } = await npxPrdash(join(repo, 'server'), launcherEnv(scratch()), 'version');
    expect(stdout).toMatch(/^prdash \d+\.\d+\.\d+/);
  }, scaled(60_000));

  it('passes the launcher\'s exit code and message through', async () => {
    const err = await npxPrdash(repo, launcherEnv(scratch()), 'nonsense').catch((e: { code: number; stderr: string }) => e);
    expect(err).toMatchObject({ code: 1 });
    expect((err as { stderr: string }).stderr).toMatch(/^Usage: prdash </);
  }, scaled(60_000));
});
