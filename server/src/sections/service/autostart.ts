import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';

/**
 * Start at login, disable and uninstall (ADR-0009, ADR-0020). Everything here is opt-in and reversible, and changes the
 * machine outside the data folder in exactly one way: one launchd agent for this user, in `~/Library/LaunchAgents`, marked
 * as ours. Turning it off or uninstalling removes that file and nothing else; a file with the same name that we did not
 * write is left alone. macOS only so far: other systems are told so plainly. The launchd calls sit behind a port so tests
 * never touch the real one.
 */
export const AUTOSTART_LABEL = 'dev.prdash.autostart';
const MARKER_KEY = 'PRDashManaged';

export class UnsupportedPlatformError extends Error {
  constructor(platform: NodeJS.Platform) {
    super(`Start at login is only set up on macOS so far (this is ${platform}). Nothing was changed. Run \`prdash start\` yourself after you log in.`);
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

export interface AutostartDeps {
  platform: NodeJS.Platform;
  home: string;
  launchd: Launchd;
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
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function renderPlist(d: Pick<AutostartDeps, 'nodePath' | 'repoRoot' | 'launcher' | 'dataDir' | 'dataDirIsDefault'>): string {
  const env = [['PRDASH_NO_OPEN', '1'], ...(d.dataDirIsDefault ? [] : [['PRDASH_HOME', d.dataDir]])];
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
    <string>${esc(d.nodePath)}</string>
${d.launcher.endsWith('.ts') ? '    <string>--import</string>\n    <string>tsx</string>\n' : ''}    <string>${esc(d.launcher)}</string>
    <string>start</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${esc(d.repoRoot)}</string>
  <key>EnvironmentVariables</key>
  <dict>
${env.map(([k, v]) => `    <key>${esc(k as string)}</key>\n    <string>${esc(v as string)}</string>`).join('\n')}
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

const isOurs = (path: string): boolean => {
  try {
    return readFileSync(path, 'utf8').includes(`<key>${MARKER_KEY}</key>`);
  } catch {
    return false;
  }
};

export async function autostartOn(deps: AutostartDeps): Promise<{ changed: boolean; plistPath: string }> {
  if (deps.platform !== 'darwin') throw new UnsupportedPlatformError(deps.platform);
  const plistPath = plistPathFor(deps.home);
  const text = renderPlist(deps);
  if (existsSync(plistPath)) {
    if (!isOurs(plistPath)) throw new Error(`${plistPath} exists and was not installed by PR Review Dash, so it was left alone. Remove or rename it, then run \`prdash autostart on\` again.`);
    if (readFileSync(plistPath, 'utf8') === text && (await deps.launchd.isLoaded(AUTOSTART_LABEL))) return { changed: false, plistPath };
    await deps.launchd.unload(AUTOSTART_LABEL);
  }
  mkdirSync(dirname(plistPath), { recursive: true });
  mkdirSync(join(deps.dataDir, 'logs'), { recursive: true });
  writeFileSync(plistPath, text);
  await deps.launchd.load(plistPath);
  return { changed: true, plistPath };
}

export async function autostartOff(deps: AutostartDeps): Promise<{ removed: boolean; plistPath?: string; notOurs?: true }> {
  if (deps.platform !== 'darwin') return { removed: false };
  const plistPath = plistPathFor(deps.home);
  if (!existsSync(plistPath)) return { removed: false, plistPath };
  if (!isOurs(plistPath)) return { removed: false, plistPath, notOurs: true };
  await deps.launchd.unload(AUTOSTART_LABEL);
  rmSync(plistPath, { force: true });
  return { removed: true, plistPath };
}

export type AutostartStatus = { supported: false; installed: false; loaded: false } | { supported: true; installed: boolean; loaded: boolean; plistPath: string };

export async function autostartStatus(deps: AutostartDeps): Promise<AutostartStatus> {
  if (deps.platform !== 'darwin') return { supported: false, installed: false, loaded: false };
  const plistPath = plistPathFor(deps.home);
  const installed = existsSync(plistPath) && isOurs(plistPath);
  return { supported: true, installed, loaded: installed && (await deps.launchd.isLoaded(AUTOSTART_LABEL)), plistPath };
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
