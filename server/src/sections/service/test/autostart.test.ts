import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AUTOSTART_LABEL, UnsupportedPlatformError, autostartOff, autostartOn, autostartStatus, createFakeLaunchd, removeDataDir, renderPlist, type AutostartDeps } from '../autostart.js';

// ADR-0009, ADR-0020: start at login is opt-in and reversible. `prdash autostart on` installs one launchd agent for this user
// (macOS) and says where; `off`, `disable` and `uninstall` remove exactly that and nothing else. The data folder goes only
// on an explicit flag. These tests use a fake launchd and a temp "home": the real launchd and the real LaunchAgents are never touched.

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'prdash-autostart-'));
  dirs.push(d);
  return d;
};

function rig(over: Partial<AutostartDeps> = {}) {
  const home = tmp();
  const launchd = createFakeLaunchd();
  const deps: AutostartDeps = {
    platform: 'darwin', home, launchd, nodePath: '/opt/node/bin/node', repoRoot: '/work/prdash', launcher: '/work/prdash/server/src/bin/prdash.ts',
    dataDir: join(home, '.review-queue'), dataDirIsDefault: true, uid: 501, ...over,
  };
  return { home, launchd, deps, plist: join(home, 'Library', 'LaunchAgents', `${AUTOSTART_LABEL}.plist`) };
}

describe('autostart on', () => {
  it('writes one launchd agent that runs `prdash start` at login without opening a browser, loads it, and says where it is', async () => {
    const r = rig();
    const result = await autostartOn(r.deps);
    expect(result).toEqual({ changed: true, plistPath: r.plist });
    const text = readFileSync(r.plist, 'utf8');
    expect(text).toContain(`<string>${AUTOSTART_LABEL}</string>`);
    expect(text).toContain('<key>PRDashManaged</key>');
    expect(text).toContain('<key>RunAtLoad</key>\n  <true/>');
    expect(text).toMatch(/<string>\/opt\/node\/bin\/node<\/string>[\s\S]*<string>\/work\/prdash\/server\/src\/bin\/prdash\.ts<\/string>[\s\S]*<string>start<\/string>/);
    expect(text).toContain('<key>PRDASH_NO_OPEN</key>');
    expect(text).not.toContain('PRDASH_HOME'); // the default data folder needs no override
    expect(r.launchd.loaded).toEqual([AUTOSTART_LABEL]);
    expect(r.launchd.calls).toEqual([`load ${r.plist}`]);
  });

  it('records a data folder that is not the default, and escapes what goes into the file', async () => {
    const dataDir = join(tmp(), 'a&b <x>');
    const r = rig({ dataDir, dataDirIsDefault: false });
    await autostartOn(r.deps);
    const text = readFileSync(r.plist, 'utf8');
    expect(text).toContain('<key>PRDASH_HOME</key>');
    expect(text).toContain(`<string>${dataDir.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')}</string>`);
  });

  it('changes nothing the second time', async () => {
    const r = rig();
    await autostartOn(r.deps);
    expect(await autostartOn(r.deps)).toEqual({ changed: false, plistPath: r.plist });
    expect(r.launchd.calls).toEqual([`load ${r.plist}`]);
  });

  it('reloads when the file has to be rewritten (the app moved), and refuses to overwrite a file that is not ours', async () => {
    const r = rig();
    await autostartOn(r.deps);
    const moved = { ...r.deps, launcher: '/elsewhere/prdash.ts' };
    expect((await autostartOn(moved)).changed).toBe(true);
    expect(r.launchd.calls).toEqual([`load ${r.plist}`, `unload ${AUTOSTART_LABEL}`, `load ${r.plist}`]);

    const other = rig();
    mkdirSync(join(other.home, 'Library', 'LaunchAgents'), { recursive: true });
    writeFileSync(other.plist, '<plist>somebody else</plist>');
    await expect(autostartOn(other.deps)).rejects.toThrow(/not installed by PR Review Dash/);
    expect(readFileSync(other.plist, 'utf8')).toBe('<plist>somebody else</plist>');
  });

  it('says honestly that other systems are not supported yet, and touches nothing', async () => {
    for (const platform of ['linux', 'win32'] as const) {
      const r = rig({ platform });
      await expect(autostartOn(r.deps)).rejects.toBeInstanceOf(UnsupportedPlatformError);
      await expect(autostartOn(r.deps)).rejects.toThrow(/only set up on macOS so far/);
      expect(r.launchd.calls).toEqual([]);
      expect(existsSync(join(r.home, 'Library'))).toBe(false);
    }
  });
});

describe('autostart off, disable and uninstall remove only what we installed', () => {
  it('unloads the agent and deletes its file', async () => {
    const r = rig();
    await autostartOn(r.deps);
    expect(await autostartOff(r.deps)).toEqual({ removed: true, plistPath: r.plist });
    expect(existsSync(r.plist)).toBe(false);
    expect(r.launchd.loaded).toEqual([]);
  });

  it('does nothing when it was never turned on', async () => {
    const r = rig();
    expect(await autostartOff(r.deps)).toEqual({ removed: false, plistPath: r.plist });
    expect(r.launchd.calls).toEqual([]);
  });

  it('leaves a file that is not ours alone, and says so', async () => {
    const r = rig();
    mkdirSync(join(r.home, 'Library', 'LaunchAgents'), { recursive: true });
    writeFileSync(r.plist, '<plist>somebody else</plist>');
    expect(await autostartOff(r.deps)).toEqual({ removed: false, plistPath: r.plist, notOurs: true });
    expect(readFileSync(r.plist, 'utf8')).toBe('<plist>somebody else</plist>');
    expect(r.launchd.calls).toEqual([]);
  });

  it('is a quiet no-op on systems where it was never possible', async () => {
    const r = rig({ platform: 'linux' });
    expect(await autostartOff(r.deps)).toEqual({ removed: false });
  });

  it('reports the state: off, on, on but not loaded, or not supported', async () => {
    const r = rig();
    expect(await autostartStatus(r.deps)).toEqual({ supported: true, installed: false, loaded: false, plistPath: r.plist });
    await autostartOn(r.deps);
    expect(await autostartStatus(r.deps)).toMatchObject({ installed: true, loaded: true });
    r.launchd.loaded.length = 0;
    expect(await autostartStatus(r.deps)).toMatchObject({ installed: true, loaded: false });
    expect(await autostartStatus({ ...r.deps, platform: 'linux' })).toEqual({ supported: false, installed: false, loaded: false });
  });

  it('renders the same file for the same inputs', () => {
    const a = renderPlist({ nodePath: '/n', repoRoot: '/r', launcher: '/r/p.ts', dataDir: '/d', dataDirIsDefault: true });
    expect(a).toBe(renderPlist({ nodePath: '/n', repoRoot: '/r', launcher: '/r/p.ts', dataDir: '/d', dataDirIsDefault: true }));
  });

  it('runs a checkout through tsx, and a release (compiled JavaScript) with plain node', () => {
    const args = (launcher: string): string[] =>
      [...renderPlist({ nodePath: '/n', repoRoot: '/r', launcher, dataDir: '/d', dataDirIsDefault: true }).matchAll(/<string>([^<]*)<\/string>/g)].map((m) => m[1] as string);
    expect(args('/r/server/src/bin/prdash.ts')).toEqual(expect.arrayContaining(['/n', '--import', 'tsx', '/r/server/src/bin/prdash.ts', 'start']));
    const release = args('/r/server/src/bin/prdash.js');
    expect(release).toEqual(expect.arrayContaining(['/n', '/r/server/src/bin/prdash.js', 'start']));
    expect(release).not.toContain('tsx');
    expect(release).not.toContain('--import');
  });
});

describe('removing the data folder is explicit, and guarded', () => {
  const ours = (): string => {
    const d = join(tmp(), '.review-queue');
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, 'review-queue.db'), 'x');
    writeFileSync(join(d, 'settings.txt'), 'x');
    return d;
  };

  it('removes a folder that holds the app’s database', () => {
    const d = ours();
    expect(removeDataDir(d, { home: '/home/someone-else' })).toEqual({ removed: true });
    expect(existsSync(d)).toBe(false);
  });

  it('refuses the home folder, the filesystem root, a parent of home, a relative path, and a folder that is not the app’s', () => {
    const home = tmp();
    mkdirSync(join(home, 'docs'));
    writeFileSync(join(home, 'review-queue.db'), 'x'); // even with the file in it, a home folder is never removed
    expect(() => removeDataDir(home, { home })).toThrow(/Refusing/);
    expect(() => removeDataDir('/', { home })).toThrow(/Refusing/);
    expect(() => removeDataDir(join(home, '..'), { home })).toThrow(/Refusing/);
    expect(() => removeDataDir('relative/dir', { home })).toThrow(/Refusing/);
    const stranger = join(tmp(), 'photos');
    mkdirSync(stranger);
    writeFileSync(join(stranger, 'cat.jpg'), 'x');
    expect(() => removeDataDir(stranger, { home })).toThrow(/does not look like/);
    expect(existsSync(join(stranger, 'cat.jpg'))).toBe(true);
  });

  it('says there was nothing to remove when the folder is not there', () => {
    expect(removeDataDir(join(tmp(), 'gone'), { home: '/h' })).toEqual({ removed: false });
  });
});
