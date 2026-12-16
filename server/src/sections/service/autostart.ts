import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';

/**
 * Start at login, disable and uninstall (ADR-0009, ADR-0020). Everything here is opt-in and reversible, and changes the
 * machine outside the data folder in exactly one way, by system, each marked as ours:
 *   - macOS: one launchd agent for this user, in `~/Library/LaunchAgents`;
 *   - Linux: one systemd user unit, in `~/.config/systemd/user`;
 *   - Windows: one Task Scheduler task for this user, run at logon (best effort until proven there, ADR-0020).
 * Turning it off or uninstalling removes that entry and nothing else; one with the same name that we did not write is left
 * alone. The launchd, systemd and Task Scheduler calls sit behind ports so tests never touch the real ones.
 */
export const AUTOSTART_LABEL = 'dev.prdash.autostart';
export const SYSTEMD_UNIT = 'prdash-autostart.service';
const TASK_NAME = 'PRDashAutostart';
const MARKER_KEY = 'PRDashManaged';

export type AutostartKind = 'launchd' | 'systemd' | 'task';

export class UnsupportedPlatformError extends Error {
  constructor(platform: NodeJS.Platform) {
    super(`Start at login is set up on macOS, Linux (systemd) and Windows only (this is ${platform}). Nothing was changed. Run \`prdash start\` yourself after you log in.`);
    this.name = 'UnsupportedPlatformError';
  }
}

export interface Launchd {
  /** `launchctl bootstrap gui/<uid> <plist>` */
  load(plistPath: string): Promise<void>;
  /** `launchctl bootout gui/<uid>/<label>`; already-unloaded is not an error. */
  unload(label: string): Promise<void>;
  isLoaded(label: string): Promise<boolean>;
}

const run = promisify(execFile);

export function createRealLaunchd(uid: number): Launchd {
  const domain = `gui/${uid}`;
  return {
    async load(plistPath) {
      await run('launchctl', ['bootstrap', domain, plistPath]);
    },
    async unload(label) {
      await run('launchctl', ['bootout', `${domain}/${label}`]).catch(() => undefined);
    },
    async isLoaded(label) {
      return run('launchctl', ['print', `${domain}/${label}`]).then(() => true, () => false);
    },
  };
}

export interface FakeLaunchd extends Launchd {
  readonly loaded: string[];
  readonly calls: string[];
}

export function createFakeLaunchd(): FakeLaunchd {
  const loaded: string[] = [];
  const calls: string[] = [];
  return {
    loaded,
    calls,
    load(plistPath) {
      calls.push(`load ${plistPath}`);
      loaded.push(AUTOSTART_LABEL);
      return Promise.resolve();
    },
    unload(label) {
      calls.push(`unload ${label}`);
      const at = loaded.indexOf(label);
      if (at >= 0) loaded.splice(at, 1);
      return Promise.resolve();
    },
    isLoaded: (label) => Promise.resolve(loaded.includes(label)),
  };
}

/** The systemd user manager: `systemctl --user`. */
export interface Systemd {
  /** `systemctl --user daemon-reload` */
  reload(): Promise<void>;
  /** `systemctl --user enable --now <unit>` */
  enable(unit: string): Promise<void>;
  /** `systemctl --user disable --now <unit>`; already-disabled is not an error. */
  disable(unit: string): Promise<void>;
  isEnabled(unit: string): Promise<boolean>;
}

export function createRealSystemd(): Systemd {
  const ctl = (...args: string[]): Promise<unknown> => run('systemctl', ['--user', ...args]);
  const explain = (e: unknown): Error => new Error(`\`systemctl --user\` failed: ${e instanceof Error ? e.message : String(e)}. Start at login on Linux needs systemd and a user session.`, { cause: e });
  return {
    reload: () => ctl('daemon-reload').then(() => undefined, (e: unknown) => Promise.reject(explain(e))),
    enable: (unit) => ctl('enable', '--now', unit).then(() => undefined, (e: unknown) => Promise.reject(explain(e))),
    disable: (unit) => ctl('disable', '--now', unit).then(() => undefined, () => undefined),
    isEnabled: (unit) => ctl('is-enabled', unit).then(() => true, () => false),
  };
}

export interface FakeSystemd extends Systemd {
  readonly enabled: string[];
  readonly calls: string[];
}

export function createFakeSystemd(opts: { failEnable?: boolean } = {}): FakeSystemd {
  const enabled: string[] = [];
  const calls: string[] = [];
  return {
    enabled,
    calls,
    reload() {
      calls.push('reload');
      return Promise.resolve();
    },
    enable(unit) {
      calls.push(`enable ${unit}`);
      if (opts.failEnable) return Promise.reject(new Error('`systemctl --user` failed: no user session. Start at login on Linux needs systemd and a user session.'));
      enabled.push(unit);
      return Promise.resolve();
    },
    disable(unit) {
      calls.push(`disable ${unit}`);
      const at = enabled.indexOf(unit);
      if (at >= 0) enabled.splice(at, 1);
      return Promise.resolve();
    },
    isEnabled: (unit) => Promise.resolve(enabled.includes(unit)),
  };
}

/** Windows Task Scheduler: `schtasks`. A task is defined by its XML, which also carries our marker. */
export interface TaskScheduler {
  /** `schtasks /Create /TN <name> /XML <file> /F` */
  create(name: string, xml: string): Promise<void>;
  /** `schtasks /Delete /TN <name> /F`; absent is not an error. */
  remove(name: string): Promise<void>;
  /** `schtasks /Query /TN <name> /XML`: the task's XML, or undefined when there is no such task. */
  read(name: string): Promise<string | undefined>;
}

export function createRealTaskScheduler(scratchDir: string): TaskScheduler {
  return {
    async create(name, xml) {
      mkdirSync(scratchDir, { recursive: true });
      const file = join(scratchDir, `${name}.xml`);
      // schtasks reads task XML as UTF-16 with a byte-order mark.
      writeFileSync(file, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, 'utf16le')]));
      try {
        await run('schtasks', ['/Create', '/TN', name, '/XML', file, '/F']);
      } catch (e) {
        throw new Error(`\`schtasks\` could not create the task: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
      } finally {
        rmSync(file, { force: true });
      }
    },
    async remove(name) {
      await run('schtasks', ['/Delete', '/TN', name, '/F']).catch(() => undefined);
    },
    read: (name) => run('schtasks', ['/Query', '/TN', name, '/XML']).then((r) => r.stdout, () => undefined),
  };
}

export interface FakeTaskScheduler extends TaskScheduler {
  readonly tasks: Map<string, string>;
  readonly calls: string[];
}

export function createFakeTaskScheduler(): FakeTaskScheduler {
  const tasks = new Map<string, string>();
  const calls: string[] = [];
  return {
    tasks,
    calls,
    create(name, xml) {
      calls.push(`create ${name}`);
      tasks.set(name, xml);
      return Promise.resolve();
    },
    remove(name) {
      calls.push(`remove ${name}`);
      tasks.delete(name);
      return Promise.resolve();
    },
    read: (name) => Promise.resolve(tasks.get(name)),
  };
}

export interface AutostartDeps {
  platform: NodeJS.Platform;
  home: string;
  launchd: Launchd;
  /** Linux. Required when `platform` is `linux`. */
  systemd?: Systemd;
  /** Windows. Required when `platform` is `win32`. */
  taskScheduler?: TaskScheduler;
  /** Linux: where user units go (`$XDG_CONFIG_HOME`); `<home>/.config` when not set. */
  configHome?: string;
  /** Windows: `DOMAIN\\user`, so the task is tied to this user. */
  windowsUser?: string;
  nodePath: string;
  /** The checkout, or the installed release, the app runs from (the working directory, so `tsx` is found in a checkout). */
  repoRoot: string;
  /** Path to the launcher: `server/src/bin/prdash.ts` in a checkout (run through tsx), `prdash.js` in a release (plain node). */
  launcher: string;
  dataDir: string;
  /** False when the user chose a data folder with PRDASH_HOME: it is recorded in the agent so login uses the same one. */
  dataDirIsDefault: boolean;
  uid: number;
}

const plistPathFor = (home: string): string => join(home, 'Library', 'LaunchAgents', `${AUTOSTART_LABEL}.plist`);
const unitPathFor = (d: Pick<AutostartDeps, 'home' | 'configHome'>): string => join(d.configHome ?? join(d.home, '.config'), 'systemd', 'user', SYSTEMD_UNIT);
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

type Entry = Pick<AutostartDeps, 'nodePath' | 'repoRoot' | 'launcher' | 'dataDir' | 'dataDirIsDefault'>;

/** What runs at login: node, tsx for a checkout and not for a release, then the launcher with `start`. */
const programArguments = (d: Entry): string[] => [d.nodePath, ...(d.launcher.endsWith('.ts') ? ['--import', 'tsx'] : []), d.launcher, 'start'];
/** The environment the login entry sets: no browser, and the data folder when it is not the default. */
const environment = (d: Entry): [string, string][] => [['PRDASH_NO_OPEN', '1'], ...(d.dataDirIsDefault ? [] : ([['PRDASH_HOME', d.dataDir]] as [string, string][]))];

export function renderPlist(d: Entry): string {
  const env = environment(d);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${AUTOSTART_LABEL}</string>
  <key>${MARKER_KEY}</key>
  <true/>
  <key>ProgramArguments</key>
  <array>
${programArguments(d).map((a) => `    <string>${esc(a)}</string>`).join('\n')}
  </array>
  <key>WorkingDirectory</key>
  <string>${esc(d.repoRoot)}</string>
  <key>EnvironmentVariables</key>
  <dict>
${env.map(([k, v]) => `    <key>${esc(k)}</key>\n    <string>${esc(v)}</string>`).join('\n')}
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${esc(join(d.dataDir, 'logs', 'autostart.log'))}</string>
  <key>StandardErrorPath</key>
  <string>${esc(join(d.dataDir, 'logs', 'autostart.log'))}</string>
</dict>
</plist>
`;
}

/** A systemd word: quoted when it holds anything systemd would split or expand. `%` and `$` are doubled, `"` and `\` escaped. */
const unitWord = (w: string): string => (/^[\w@%:,./+=-]+$/.test(w) && !w.includes('%') ? w : `"${w.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%').replace(/\$/g, '$$$$')}"`);

/**
 * The Linux entry: a user unit that runs `prdash start` once at login and stays "active" (the processes live under PM2, in
 * this unit's control group, so stopping the unit or logging out stops them). It is marked as ours in a comment.
 */
export function renderUnit(d: Entry): string {
  const env = environment(d);
  return `# ${MARKER_KEY}: written by \`prdash autostart on\`; remove it with \`prdash autostart off\`.
[Unit]
Description=PR Review Dash

[Service]
Type=oneshot
RemainAfterExit=yes
WorkingDirectory=${unitWord(d.repoRoot)}
${env.map(([k, v]) => `Environment=${unitWord(`${k}=${v}`)}`).join('\n')}
ExecStart=${programArguments(d).map(unitWord).join(' ')}
ExecStop=${[...programArguments(d).slice(0, -1), 'stop'].map(unitWord).join(' ')}

[Install]
WantedBy=default.target
`;
}

/** The Windows task name: fixed for the default data folder; one that names the folder otherwise, so a test or a second data folder never meets the real one. */
export const taskNameFor = (d: Pick<AutostartDeps, 'dataDir' | 'dataDirIsDefault'>): string =>
  d.dataDirIsDefault ? TASK_NAME : `${TASK_NAME}-${createHash('sha256').update(resolve(d.dataDir)).digest('hex').slice(0, 8)}`;

/** `cmd.exe` quoting for one argument inside a `/c "..."` string: double quotes around it. A quote inside a path cannot be a Windows path anyway. */
const cmdWord = (w: string): string => `"${w.replace(/"/g, '')}"`;

/**
 * The Windows entry: a task that runs at this user's logon, hidden, with `set` lines for the environment, then
 * `prdash start`. Its description carries our marker and a fingerprint of what it runs, so `on` twice changes nothing.
 */
export function renderTask(d: Entry & Pick<AutostartDeps, 'windowsUser'>): string {
  const command = [...environment(d).map(([k, v]) => `set ${cmdWord(`${k}=${v}`)}`), programArguments(d).map(cmdWord).join(' ')].join(' && ');
  const fingerprint = createHash('sha256').update(`${command}\n${d.repoRoot}`).digest('hex').slice(0, 16);
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>PR Review Dash. ${MARKER_KEY}:${fingerprint}. Written by \`prdash autostart on\`; remove it with \`prdash autostart off\`.</Description>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger>
      <Enabled>true</Enabled>${d.windowsUser === undefined ? '' : `\n      <UserId>${esc(d.windowsUser)}</UserId>`}
    </LogonTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <ExecutionTimeLimit>PT10M</ExecutionTimeLimit>
    <Hidden>true</Hidden>
    <Enabled>true</Enabled>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>cmd.exe</Command>
      <Arguments>${esc(`/c "${command}"`)}</Arguments>
      <WorkingDirectory>${esc(d.repoRoot)}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
`;
}

/** One place the entry lives, and how to put it there and take it away. */
interface Backend {
  kind: AutostartKind;
  /** The file, or the task name. */
  entry: string;
  render(): string;
  /** What is installed now, or undefined when nothing is. */
  read(): Promise<string | undefined>;
  /** Whether what is installed does the same as what we would write now. */
  same(installed: string, wanted: string): boolean;
  write(text: string): Promise<void>;
  remove(): Promise<void>;
  /** Starts it, and every login after. */
  activate(): Promise<void>;
  deactivate(): Promise<void>;
  isActive(): Promise<boolean>;
}

const readIfThere = (path: string): string | undefined => (existsSync(path) ? readFileSync(path, 'utf8') : undefined);

function backendFor(deps: AutostartDeps): Backend | undefined {
  if (deps.platform === 'darwin') {
    const path = plistPathFor(deps.home);
    return {
      kind: 'launchd',
      entry: path,
      render: () => renderPlist(deps),
      read: () => Promise.resolve(readIfThere(path)),
      same: (a, b) => a === b,
      write: (text) => {
        mkdirSync(dirname(path), { recursive: true });
        mkdirSync(join(deps.dataDir, 'logs'), { recursive: true });
        writeFileSync(path, text);
        return Promise.resolve();
      },
      remove: () => (rmSync(path, { force: true }), Promise.resolve()),
      activate: () => deps.launchd.load(path),
      deactivate: () => deps.launchd.unload(AUTOSTART_LABEL),
      isActive: () => deps.launchd.isLoaded(AUTOSTART_LABEL),
    };
  }
  if (deps.platform === 'linux') {
    const systemd = deps.systemd;
    if (systemd === undefined) throw new Error('Start at login on Linux needs a systemd port.');
    const path = unitPathFor(deps);
    return {
      kind: 'systemd',
      entry: path,
      render: () => renderUnit(deps),
      read: () => Promise.resolve(readIfThere(path)),
      same: (a, b) => a === b,
      write: async (text) => {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, text);
        await systemd.reload();
      },
      remove: async () => {
        rmSync(path, { force: true });
        await systemd.reload();
      },
      activate: () => systemd.enable(SYSTEMD_UNIT),
      deactivate: () => systemd.disable(SYSTEMD_UNIT),
      isActive: () => systemd.isEnabled(SYSTEMD_UNIT),
    };
  }
  if (deps.platform === 'win32') {
    const tasks = deps.taskScheduler;
    if (tasks === undefined) throw new Error('Start at login on Windows needs a task scheduler port.');
    const name = taskNameFor(deps);
    const fingerprint = (xml: string): string | undefined => new RegExp(`${MARKER_KEY}:([0-9a-f]+)`).exec(xml)?.[1];
    return {
      kind: 'task',
      entry: name,
      render: () => renderTask(deps),
      read: () => tasks.read(name),
      // Task Scheduler stores the XML in its own shape: compare what we put in the description, not the text.
      same: (a, b) => fingerprint(a) !== undefined && fingerprint(a) === fingerprint(b),
      write: (text) => tasks.create(name, text),
      remove: () => tasks.remove(name),
      activate: () => Promise.resolve(), // a logon task is armed when it is created
      deactivate: () => Promise.resolve(),
      isActive: async () => (await tasks.read(name)) !== undefined,
    };
  }
  return undefined;
}

const isOurs = (installed: string): boolean => installed.includes(MARKER_KEY);
const notOursMessage = (b: Backend): string => `${b.entry} exists and was not installed by PR Review Dash, so it was left alone. Remove or rename it, then run \`prdash autostart on\` again.`;

export async function autostartOn(deps: AutostartDeps): Promise<{ changed: boolean; kind: AutostartKind; entry: string }> {
  const b = backendFor(deps);
  if (b === undefined) throw new UnsupportedPlatformError(deps.platform);
  const text = b.render();
  const installed = await b.read();
  if (installed !== undefined) {
    if (!isOurs(installed)) throw new Error(notOursMessage(b));
    if (b.same(installed, text) && (await b.isActive())) return { changed: false, kind: b.kind, entry: b.entry };
    await b.deactivate();
  }
  await b.write(text);
  try {
    await b.activate();
  } catch (e) {
    // Reversible means a failed turn-on leaves nothing behind either.
    await b.remove().catch(() => undefined);
    throw e;
  }
  return { changed: true, kind: b.kind, entry: b.entry };
}

export async function autostartOff(deps: AutostartDeps): Promise<{ removed: boolean; kind?: AutostartKind; entry?: string; notOurs?: true }> {
  const b = backendFor(deps);
  if (b === undefined) return { removed: false };
  const installed = await b.read();
  if (installed === undefined) return { removed: false, kind: b.kind, entry: b.entry };
  if (!isOurs(installed)) return { removed: false, kind: b.kind, entry: b.entry, notOurs: true };
  await b.deactivate();
  await b.remove();
  return { removed: true, kind: b.kind, entry: b.entry };
}

export type AutostartStatus = { supported: false; installed: false; loaded: false } | { supported: true; kind: AutostartKind; installed: boolean; loaded: boolean; entry: string };

export async function autostartStatus(deps: AutostartDeps): Promise<AutostartStatus> {
  const b = backendFor(deps);
  if (b === undefined) return { supported: false, installed: false, loaded: false };
  const installed = await b.read();
  const ours = installed !== undefined && isOurs(installed);
  return { supported: true, kind: b.kind, installed: ours, loaded: ours && (await b.isActive()), entry: b.entry };
}

/**
 * Removes the data folder, for `prdash uninstall --remove-data --yes` only. Refuses anything that is not plainly the
 * app's own folder: it must be absolute, not the home folder or a folder that holds it, and hold the app's database.
 */
export function removeDataDir(dataDir: string, opts: { home: string }): { removed: boolean } {
  if (!isAbsolute(dataDir)) throw new Error(`Refusing to remove "${dataDir}": it is not an absolute path.`);
  const dir = resolve(dataDir);
  const rel = relative(dir, resolve(opts.home));
  if (dir === resolve(dir, '..') || rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) throw new Error(`Refusing to remove "${dir}": it is the home folder, the filesystem root, or a folder that holds the home folder.`);
  if (!existsSync(dir)) return { removed: false };
  if (!readdirSync(dir).includes('review-queue.db')) throw new Error(`Refusing to remove "${dir}": it does not look like a PR Review Dash data folder (no review-queue.db in it). Remove it yourself if you are sure.`);
  rmSync(dir, { recursive: true, force: true });
  return { removed: true };
}
