import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AUTOSTART_LABEL, SYSTEMD_UNIT, UnsupportedPlatformError, autostartOff, autostartOn, autostartStatus, createFakeLaunchd, createFakeSystemd, createFakeTaskScheduler, removeDataDir, renderPlist, renderTask, renderUnit, taskNameFor, type AutostartDeps } from '../autostart.js';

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
    expect(result).toEqual({ changed: true, kind: 'launchd', entry: r.plist });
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

  // The folder name has < > & in it: Windows does not allow those in a path.
  it.skipIf(process.platform === 'win32')('records a data folder that is not the default, and escapes what goes into the file', async () => {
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
    expect(await autostartOn(r.deps)).toEqual({ changed: false, kind: 'launchd', entry: r.plist });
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

  it('says honestly that other systems are not supported, and touches nothing', async () => {
    for (const platform of ['freebsd', 'aix'] as const) {
      const r = rig({ platform });
      await expect(autostartOn(r.deps)).rejects.toBeInstanceOf(UnsupportedPlatformError);
      await expect(autostartOn(r.deps)).rejects.toThrow(/macOS, Linux \(systemd\) and Windows only/);
      expect(r.launchd.calls).toEqual([]);
      expect(existsSync(join(r.home, 'Library'))).toBe(false);
    }
  });
});

describe('autostart off, disable and uninstall remove only what we installed', () => {
  it('unloads the agent and deletes its file', async () => {
    const r = rig();
    await autostartOn(r.deps);
    expect(await autostartOff(r.deps)).toEqual({ removed: true, kind: 'launchd', entry: r.plist });
    expect(existsSync(r.plist)).toBe(false);
    expect(r.launchd.loaded).toEqual([]);
  });

  it('does nothing when it was never turned on', async () => {
    const r = rig();
    expect(await autostartOff(r.deps)).toEqual({ removed: false, kind: 'launchd', entry: r.plist });
    expect(r.launchd.calls).toEqual([]);
  });

  it('leaves a file that is not ours alone, and says so', async () => {
    const r = rig();
    mkdirSync(join(r.home, 'Library', 'LaunchAgents'), { recursive: true });
    writeFileSync(r.plist, '<plist>somebody else</plist>');
    expect(await autostartOff(r.deps)).toEqual({ removed: false, kind: 'launchd', entry: r.plist, notOurs: true });
    expect(readFileSync(r.plist, 'utf8')).toBe('<plist>somebody else</plist>');
    expect(r.launchd.calls).toEqual([]);
  });

  it('is a quiet no-op on systems where it was never possible', async () => {
    const r = rig({ platform: 'freebsd' });
    expect(await autostartOff(r.deps)).toEqual({ removed: false });
  });

  it('reports the state: off, on, on but not loaded, or not supported', async () => {
    const r = rig();
    expect(await autostartStatus(r.deps)).toEqual({ supported: true, kind: 'launchd', installed: false, loaded: false, entry: r.plist });
    await autostartOn(r.deps);
    expect(await autostartStatus(r.deps)).toMatchObject({ installed: true, loaded: true });
    r.launchd.loaded.length = 0;
    expect(await autostartStatus(r.deps)).toMatchObject({ installed: true, loaded: false });
    expect(await autostartStatus({ ...r.deps, platform: 'freebsd' })).toEqual({ supported: false, installed: false, loaded: false });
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

// Linux and Windows (#200): the same promise as the launchd agent, behind fake systemd and Task Scheduler ports.

function linux(over: Partial<AutostartDeps> = {}, opts: { failEnable?: boolean } = {}) {
  const home = tmp();
  const systemd = createFakeSystemd(opts);
  const deps: AutostartDeps = {
    platform: 'linux', home, launchd: createFakeLaunchd(), systemd, nodePath: '/usr/bin/node', repoRoot: '/opt/prdash', launcher: '/opt/prdash/server/src/bin/prdash.js',
    dataDir: join(home, '.review-queue'), dataDirIsDefault: true, uid: 1000, ...over,
  };
  return { home, systemd, deps, unit: join(over.configHome ?? join(home, '.config'), 'systemd', 'user', SYSTEMD_UNIT) };
}

describe('start at login on Linux: one systemd user unit', () => {
  it('writes the unit, reloads systemd, enables it, and says where it is', async () => {
    const r = linux();
    expect(await autostartOn(r.deps)).toEqual({ changed: true, kind: 'systemd', entry: r.unit });
    const text = readFileSync(r.unit, 'utf8');
    expect(text).toContain('PRDashManaged');
    expect(text).toContain('Type=oneshot');
    expect(text).toContain('RemainAfterExit=yes');
    expect(text).toContain('ExecStart=/usr/bin/node /opt/prdash/server/src/bin/prdash.js start');
    expect(text).toContain('ExecStop=/usr/bin/node /opt/prdash/server/src/bin/prdash.js stop');
    expect(text).toContain('Environment=PRDASH_NO_OPEN=1');
    expect(text).toContain('WantedBy=default.target');
    expect(text).not.toContain('PRDASH_HOME');
    expect(r.systemd.calls).toEqual(['reload', `enable ${SYSTEMD_UNIT}`]);
    expect(await autostartStatus(r.deps)).toEqual({ supported: true, kind: 'systemd', installed: true, loaded: true, entry: r.unit });
  });

  it('puts the unit under XDG_CONFIG_HOME when the user has one, and nowhere else outside the data folder', async () => {
    const config = join(tmp(), 'xdg');
    const r = linux({ configHome: config });
    await autostartOn(r.deps);
    expect(existsSync(r.unit)).toBe(true);
    expect(r.unit.startsWith(config)).toBe(true);
    expect(existsSync(join(r.home, '.config'))).toBe(false);
  });

  it('runs a checkout through tsx and a release with plain node', () => {
    const d = { nodePath: '/n', repoRoot: '/r', dataDir: '/d', dataDirIsDefault: true };
    expect(renderUnit({ ...d, launcher: '/r/server/src/bin/prdash.ts' })).toContain('ExecStart=/n --import tsx /r/server/src/bin/prdash.ts start');
    expect(renderUnit({ ...d, launcher: '/r/server/src/bin/prdash.js' })).not.toContain('tsx');
  });

  it('quotes what systemd would split or expand, and records a data folder that is not the default', () => {
    const text = renderUnit({ nodePath: '/opt/my node/bin/node', repoRoot: '/work/pr dash', launcher: '/work/pr dash/prdash.js', dataDir: '/data/100%/a "b" $HOME', dataDirIsDefault: false });
    expect(text).toContain('ExecStart="/opt/my node/bin/node" "/work/pr dash/prdash.js" start');
    expect(text).toContain('WorkingDirectory="/work/pr dash"');
    expect(text).toContain('Environment="PRDASH_HOME=/data/100%%/a \\"b\\" $$HOME"');
  });

  it('changes nothing the second time, rewrites when the app moved, and refuses a unit that is not ours', async () => {
    const r = linux();
    await autostartOn(r.deps);
    expect(await autostartOn(r.deps)).toEqual({ changed: false, kind: 'systemd', entry: r.unit });
    expect(r.systemd.calls).toEqual(['reload', `enable ${SYSTEMD_UNIT}`]);
    expect((await autostartOn({ ...r.deps, launcher: '/elsewhere/prdash.js' })).changed).toBe(true);
    expect(r.systemd.calls).toEqual(['reload', `enable ${SYSTEMD_UNIT}`, `disable ${SYSTEMD_UNIT}`, 'reload', `enable ${SYSTEMD_UNIT}`]);

    const other = linux();
    mkdirSync(join(other.home, '.config', 'systemd', 'user'), { recursive: true });
    writeFileSync(other.unit, '[Unit]\nDescription=somebody else\n');
    await expect(autostartOn(other.deps)).rejects.toThrow(/not installed by PR Review Dash/);
    expect(readFileSync(other.unit, 'utf8')).toBe('[Unit]\nDescription=somebody else\n');
    expect(other.systemd.calls).toEqual([]);
  });

  it('leaves nothing behind when systemd will not enable it', async () => {
    const r = linux({}, { failEnable: true });
    await expect(autostartOn(r.deps)).rejects.toThrow(/needs systemd and a user session/);
    expect(existsSync(r.unit)).toBe(false);
    expect(await autostartStatus(r.deps)).toMatchObject({ installed: false });
  });

  it('off disables the unit and deletes only its own file; a unit that is not ours is left alone', async () => {
    const r = linux();
    await autostartOn(r.deps);
    expect(await autostartOff(r.deps)).toEqual({ removed: true, kind: 'systemd', entry: r.unit });
    expect(existsSync(r.unit)).toBe(false);
    expect(r.systemd.enabled).toEqual([]);
    expect(await autostartOff(r.deps)).toEqual({ removed: false, kind: 'systemd', entry: r.unit });

    const other = linux();
    mkdirSync(join(other.home, '.config', 'systemd', 'user'), { recursive: true });
    writeFileSync(other.unit, '[Unit]\nDescription=somebody else\n');
    expect(await autostartOff(other.deps)).toEqual({ removed: false, kind: 'systemd', entry: other.unit, notOurs: true });
    expect(readFileSync(other.unit, 'utf8')).toContain('somebody else');
    expect(other.systemd.calls).toEqual([]);
  });
});

function windows(over: Partial<AutostartDeps> = {}) {
  const home = tmp();
  const taskScheduler = createFakeTaskScheduler();
  const deps: AutostartDeps = {
    platform: 'win32', home, launchd: createFakeLaunchd(), taskScheduler, nodePath: 'C:\\Program Files\\nodejs\\node.exe', repoRoot: 'C:\\Users\\me\\prdash',
    launcher: 'C:\\Users\\me\\prdash\\server\\src\\bin\\prdash.js', dataDir: join(home, '.review-queue'), dataDirIsDefault: true, uid: 0, windowsUser: 'PC\\me', ...over,
  };
  return { home, taskScheduler, deps };
}

describe('start at login on Windows: one Task Scheduler task', () => {
  it('creates a task that runs at this user\'s logon, and says its name', async () => {
    const r = windows();
    expect(await autostartOn(r.deps)).toEqual({ changed: true, kind: 'task', entry: 'PRDashAutostart' });
    const xml = r.taskScheduler.tasks.get('PRDashAutostart') as string;
    expect(xml).toContain('<LogonTrigger>');
    expect(xml).toContain('<UserId>PC\\me</UserId>');
    expect(xml).toContain('PRDashManaged:');
    expect(xml).toContain('<RunLevel>LeastPrivilege</RunLevel>');
    expect(xml).toContain('<Command>cmd.exe</Command>');
    expect(xml).toContain('set "PRDASH_NO_OPEN=1" &amp;&amp; ');
    expect(xml).toContain('"C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\me\\prdash\\server\\src\\bin\\prdash.js" "start"');
    expect(xml).toContain('<WorkingDirectory>C:\\Users\\me\\prdash</WorkingDirectory>');
    expect(xml).not.toContain('PRDASH_HOME');
    expect(r.taskScheduler.calls).toEqual(['create PRDashAutostart']);
    expect(existsSync(join(r.home, 'Library'))).toBe(false);
  });

  it('records a data folder that is not the default, under a task name of its own', async () => {
    const a = windows({ dataDir: 'D:\\data\\one', dataDirIsDefault: false });
    const b = windows({ dataDir: 'D:\\data\\two', dataDirIsDefault: false });
    expect(taskNameFor(a.deps)).toMatch(/^PRDashAutostart-[0-9a-f]{8}$/);
    expect(taskNameFor(a.deps)).not.toBe(taskNameFor(b.deps));
    expect(taskNameFor(windows().deps)).toBe('PRDashAutostart');
    await autostartOn(a.deps);
    expect(a.taskScheduler.tasks.get(taskNameFor(a.deps))).toContain('PRDASH_HOME=D:\\data\\one');
  });

  it('escapes what goes into the XML', () => {
    const xml = renderTask({ nodePath: 'C:\\a&b\\node.exe', repoRoot: 'C:\\<r>', launcher: 'C:\\a&b\\prdash.js', dataDir: 'C:\\d', dataDirIsDefault: true });
    expect(xml).toContain('a&amp;b');
    expect(xml).toContain('C:\\&lt;r&gt;');
    expect(xml).not.toContain('<UserId>');
  });

  it('changes nothing the second time (the stored XML may be reshaped by Task Scheduler), rewrites when the app moved', async () => {
    const r = windows();
    await autostartOn(r.deps);
    // Task Scheduler hands the XML back in its own shape; only the marker and fingerprint survive in the description.
    r.taskScheduler.tasks.set('PRDashAutostart', `<Task><RegistrationInfo>${(/<Description>[^<]*<\/Description>/.exec(r.taskScheduler.tasks.get('PRDashAutostart') as string) as RegExpExecArray)[0]}</RegistrationInfo></Task>`);
    expect(await autostartOn(r.deps)).toEqual({ changed: false, kind: 'task', entry: 'PRDashAutostart' });
    expect(r.taskScheduler.calls).toEqual(['create PRDashAutostart']);
    expect((await autostartOn({ ...r.deps, launcher: 'C:\\elsewhere\\prdash.js' })).changed).toBe(true);
    expect(r.taskScheduler.calls).toEqual(['create PRDashAutostart', 'create PRDashAutostart']);
  });

  it('refuses a task of the same name that is not ours, and off leaves it alone', async () => {
    const r = windows();
    r.taskScheduler.tasks.set('PRDashAutostart', '<Task>somebody else</Task>');
    await expect(autostartOn(r.deps)).rejects.toThrow(/not installed by PR Review Dash/);
    expect(await autostartOff(r.deps)).toEqual({ removed: false, kind: 'task', entry: 'PRDashAutostart', notOurs: true });
    expect(r.taskScheduler.tasks.get('PRDashAutostart')).toBe('<Task>somebody else</Task>');
    expect(r.taskScheduler.calls).toEqual([]);
  });

  it('off removes the task, and says nothing was on when there was nothing', async () => {
    const r = windows();
    expect(await autostartOff(r.deps)).toEqual({ removed: false, kind: 'task', entry: 'PRDashAutostart' });
    await autostartOn(r.deps);
    expect(await autostartStatus(r.deps)).toEqual({ supported: true, kind: 'task', installed: true, loaded: true, entry: 'PRDashAutostart' });
    expect(await autostartOff(r.deps)).toEqual({ removed: true, kind: 'task', entry: 'PRDashAutostart' });
    expect(r.taskScheduler.tasks.size).toBe(0);
    expect(await autostartStatus(r.deps)).toMatchObject({ installed: false, loaded: false });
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
