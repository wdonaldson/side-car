import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { launcherEnv, prdashCli, scaled, serialPm2 } from './pm2-helpers.js';

// `prdash disable` and `prdash uninstall` through the real launcher, on a temp data dir and a temp HOME. Only the paths that
// cannot reach the real launchd, systemd or Task Scheduler are run here: nothing in this file turns start-at-login on (that is
// the fakes' job, in autostart.test.ts), and the temp HOME has no entry, so `off` finds nothing and changes nothing.

const home = mkdtempSync(join(tmpdir(), 'prdash-home-'));
const dataDir = join(home, '.review-queue');
const env = { ...launcherEnv(dataDir), HOME: home };
const fails = (...args: string[]) => prdashCli(env, ...args).then(() => null, (e: { stdout?: string; stderr?: string; code?: number }) => e);

afterAll(() => rmSync(home, { recursive: true, force: true }));

serialPm2();

describe('prdash autostart, disable and uninstall (ADR-0009, ADR-0020)', () => {
  it('reports start at login as off without changing anything, and refuses an unknown subcommand', async () => {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(join(dataDir, 'review-queue.db'), 'not really a database');
    const status = (await prdashCli(env, 'autostart', 'status')).stdout;
    expect(status).toMatch(['darwin', 'linux', 'win32'].includes(process.platform) ? /Start at login: off/ : /not supported on this system/);
    expect(existsSync(join(home, 'Library'))).toBe(false);
    const bad = await fails('autostart', 'maybe');
    expect(bad?.code).toBe(1);
    expect(bad?.stderr).toMatch(/Usage: prdash autostart/);
  }, scaled(60_000));

  it('disable stops everything, takes the login entry away if it is ours, and keeps the data folder', async () => {
    const out = (await prdashCli(env, 'disable')).stdout;
    expect(out).toMatch(/stopped/i);
    expect(out).toMatch(['darwin', 'linux', 'win32'].includes(process.platform) ? /Start at login was not on/ : /./);
    expect(out).toMatch(/Your data is untouched in/);
    expect(existsSync(join(dataDir, 'review-queue.db'))).toBe(true);
  }, scaled(60_000));

  it('uninstall keeps the data folder unless told twice, and says how', async () => {
    const out = (await prdashCli(env, 'uninstall')).stdout;
    expect(out).toMatch(/Your data is untouched in/);
    expect(out).toMatch(/uninstall --remove-data --yes/);
    expect(existsSync(join(dataDir, 'review-queue.db'))).toBe(true);

    const half = await fails('uninstall', '--remove-data');
    expect(half?.code).toBe(1);
    expect(half?.stderr).toMatch(/Add --yes to confirm\. Nothing was changed\./);
    expect(existsSync(join(dataDir, 'review-queue.db'))).toBe(true);
  }, scaled(90_000));

  it('uninstall --remove-data --yes removes the data folder, and nothing else of the home folder', async () => {
    writeFileSync(join(home, 'keep-me.txt'), 'mine');
    const out = (await prdashCli(env, 'uninstall', '--remove-data', '--yes')).stdout;
    expect(out).toMatch(/Removed /);
    expect(existsSync(dataDir)).toBe(false);
    expect(existsSync(join(home, 'keep-me.txt'))).toBe(true);
  }, scaled(60_000));
});
