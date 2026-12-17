import { existsSync, readFileSync, readdirSync, rmSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { MigrationFailedError, MIGRATIONS, NewerDatabaseError, RollbackError, listBackups, openStorage, pendingMigrations, rollbackToBackup } from '../sections/storage/index.js';
import { logsDir, resolveDataDir, serviceInfoPath } from '../sections/service/data-dir.js';
import { UnsupportedPlatformError, autostartOff, autostartOn, autostartStatus, createRealLaunchd, createRealSystemd, createRealTaskScheduler, removeDataDir, type AutostartDeps } from '../sections/service/autostart.js';
import { drainBeforeMigrate } from '../sections/service/drain.js';
import { resumeAutoReview } from '../sections/service/auto-review.js';
import { isPaused, setPaused } from '../sections/service/pause.js';
import { formatStatus, readStatus } from '../sections/service/status.js';
import { removeToken } from '../sections/service/launch-code.js';
import { createRealOpener, openApp } from '../sections/service/open.js';
import { runUpgrade, type UpgradeResult } from '../sections/service/upgrade.js';
import { assertNotNewer, checkDatabaseVersion, compareSemver, describeVersions } from '../sections/service/version-guard.js';
import { APP_VERSION } from '../version.js';

/**
 * The `prdash` launcher (ADR-0020): the only code that imports `pm2`. PM2 is AGPL-3.0, so it is a pinned local
 * dependency, driven unmodified through its public API with the repo's `ecosystem.config.cjs`, and never linked
 * into the rest of the app (docs/practices/dependencies-and-licences.md). It gets its own PM2 home under the data
 * dir, so it never touches a PM2 the user runs for something else.
 */

const dataDir = resolveDataDir(process.env);
process.env['PM2_HOME'] ??= join(dataDir, 'pm2');
// PM2 is optional for foreground mode (`prdash run` with no PR): without it everything but start, stop and upgrade still works.
const pm2Loaded = await import('pm2').then((m) => (m as { default: typeof import('pm2') }).default, () => undefined);
const pm2: typeof import('pm2') =
  pm2Loaded ??
  (new Proxy({} as typeof import('pm2'), {
    get: () => {
      process.stderr.write('PM2 is not installed, so this command cannot run. Run `npm install`, or use `prdash run` (no pull request) or `npm start` to run in the foreground without it.\n');
      process.exit(1);
    },
  }));

const APPS = ['prdash-service', 'prdash-worker'] as const;
const ecosystem = fileURLToPath(new URL('../../../ecosystem.config.cjs', import.meta.url));
const out = (s: string): void => void process.stdout.write(`${s}\n`);
const fail = (s: string, code = 1): never => {
  process.stderr.write(`${s}\n`);
  process.exit(code);
};

const call = <T>(fn: (cb: (err: Error | null, value: T) => void) => void): Promise<T> =>
  new Promise((resolve, reject) => fn((err, value) => (err ? reject(err) : resolve(value))));
const connect = (): Promise<void> => new Promise((resolve, reject) => pm2.connect((e) => (e ? reject(e) : resolve())));
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

interface ServiceInfo { pid: number; url: string; version?: string }
const readInfo = (): ServiceInfo | undefined => {
  try {
    return JSON.parse(readFileSync(serviceInfoPath(dataDir), 'utf8')) as ServiceInfo;
  } catch {
    return undefined;
  }
};

async function running(): Promise<string[]> {
  const list = await call<{ name?: string; pm2_env?: { status?: string } }[]>((cb) => pm2.list(cb as never));
  return list.filter((p) => p.pm2_env?.status === 'online' && APPS.includes(p.name as never)).map((p) => p.name as string);
}

const DEFAULT_DRAIN_SECONDS = 120;

/** `--drain-timeout SECONDS`, or the default; undefined when the value is not a number. */
function drainSeconds(args: string[]): number | undefined {
  const at = args.indexOf('--drain-timeout');
  const seconds = at < 0 ? DEFAULT_DRAIN_SECONDS : Number(args[at + 1]);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}
const BAD_DRAIN = '--drain-timeout takes a number of seconds, for example `prdash start --drain-timeout 600`.';

const currentCheck = (): ReturnType<typeof checkDatabaseVersion> => checkDatabaseVersion({ dataDir, migrations: MIGRATIONS, appVersion: APP_VERSION });

const drainTimeoutMessage = (running: number, waitedMs: number): string =>
  `${running} review${running === 1 ? ' is' : 's are'} still running after ${Math.round(waitedMs / 1000)} s, so the database was not upgraded and nothing was changed; the worker carries on. ` +
  `Wait for ${running === 1 ? 'it' : 'them'} to finish and run \`prdash start\` again, allow longer with \`prdash start --drain-timeout 600\`, or run \`prdash stop\` first (a stopped review is recovered the next time it starts).`;

/** Migrate here and only here: a failed migration is restored from its backup and reported before any process starts (ADR-0010). The service and the worker refuse a database that is not current. */
async function migrateDatabase(): Promise<{ from: number; to: number; backupPath: string | null }> {
  const { db, from, to, backupPath } = await openStorage({ dataDir, migrations: MIGRATIONS, appVersion: APP_VERSION, now: Date.now });
  db.close();
  return { from, to, backupPath };
}

/** Hands the ecosystem to PM2 and waits for the service to publish where it is. Assumes PM2 is connected. */
async function bringUp(): Promise<string> {
  rmSync(serviceInfoPath(dataDir), { force: true });
  await call((cb) => pm2.start(ecosystem, cb as never));
  for (let i = 0; i < 200; i++) {
    const info = readInfo();
    if (info) return info.url;
    await sleep(150);
  }
  throw new Error(`The service did not start. Look in ${logsDir(dataDir)} and run \`prdash logs\`.`);
}

async function start(args: string[]): Promise<void> {
  const seconds = drainSeconds(args);
  if (seconds === undefined) return fail(BAD_DRAIN);

  // An older build never touches a newer database (ADR-0020): refuse before draining, backing up or starting anything.
  try {
    assertNotNewer(currentCheck());
  } catch (e) {
    if (e instanceof NewerDatabaseError) return fail(e.message);
    throw e;
  }

  // A running worker is asked to drain before the database changes under it (ADR-0009): it stops taking work and the
  // reviews it is running finish. If they do not finish in time nothing is touched, and the worker carries on.
  let drained = false;
  if (pendingMigrations(join(dataDir, 'review-queue.db'), MIGRATIONS) > 0) {
    const result = await drainBeforeMigrate({ dataDir, now: Date.now, timeoutMs: seconds * 1000, say: out });
    if (result.kind === 'timeout') return fail(drainTimeoutMessage(result.running, result.waitedMs));
    drained = result.kind === 'drained';
  }

  try {
    const { from, to } = await migrateDatabase();
    if (from !== to) out(from === 0 ? `Created the database (schema ${to}).` : `Upgraded the database from version ${from} to ${to}. The backup is in ${join(dataDir, 'backups')}. To undo the upgrade, install the previous version and run \`prdash rollback --yes\`.`);
  } catch (e) {
    if (e instanceof MigrationFailedError || e instanceof NewerDatabaseError) return fail(e.message);
    throw e;
  }

  await connect();
  try {
    // The worker that drained is the old one, still waiting; start both afresh on the upgraded database.
    if (drained) for (const name of APPS) await call((cb) => pm2.delete(name, cb as never)).catch(() => undefined);
    const info = readInfo();
    if ((await running()).length === APPS.length && info) {
      out(`PR Review Dash is already running: ${info.url}\nRun \`prdash open\` to open it in your browser.`);
      // Running old code after an install is the usual surprise: say how to switch.
      if (info.version !== undefined && compareSemver(info.version, APP_VERSION) === -1) out(`It is running version ${info.version}; this install is ${APP_VERSION}. Run \`prdash upgrade\` to switch.`);
      return;
    }
    out(`PR Review Dash: ${await bringUp()}\nRun \`prdash open\` to open it in your browser.`);
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  } finally {
    pm2.disconnect();
  }
}

/** Deletes both PM2 apps and the daemon this app owns. */
async function stopProcesses(): Promise<void> {
  await connect();
  try {
    for (const name of APPS) await call((cb) => pm2.delete(name, cb as never)).catch(() => undefined);
    // The daemon is this app's own (its PM2 home is under the data dir); leave none behind.
    await call((cb) => pm2.killDaemon(cb as never)).catch(() => undefined);
  } finally {
    pm2.disconnect();
  }
  rmSync(serviceInfoPath(dataDir), { force: true });
  removeToken(dataDir);
}

async function stop(): Promise<void> {
  await stopProcesses();
  out('PR Review Dash stopped.');
}

/**
 * After installing a new version: drain, stop, back up and migrate, start (ADR-0020). `prdash start` leaves a running
 * service alone; this one always ends with the new code running. Refuses a database newer than this build.
 */
async function upgrade(args: string[]): Promise<void> {
  const seconds = drainSeconds(args);
  if (seconds === undefined) return fail(BAD_DRAIN.replace('prdash start', 'prdash upgrade'));
  out(describeVersions({ appVersion: APP_VERSION, check: currentCheck() }));
  const result: UpgradeResult = await runUpgrade({
    check: currentCheck,
    drain: () => drainBeforeMigrate({ dataDir, now: Date.now, timeoutMs: seconds * 1000, say: out }),
    stop: stopProcesses,
    migrate: migrateDatabase,
    start: async () => {
      await connect();
      try {
        return { url: await bringUp() };
      } finally {
        pm2.disconnect();
      }
    },
    say: out,
  });
  switch (result.kind) {
    case 'done':
      if (result.migrated && result.from === 0) out(`Created the database (schema ${result.to}).`);
      else if (result.migrated) out(`Upgraded the database from version ${result.from} to ${result.to}.${result.backupPath === null ? '' : ` The backup is ${result.backupPath}. To undo the upgrade, install the previous version and run \`prdash rollback --yes\`.`}`);
      out(`PR Review Dash ${APP_VERSION}: ${result.url}\nRun \`prdash open\` to open it in your browser.`);
      return;
    case 'refused-newer':
      return fail(result.error.message);
    case 'drain-timeout':
      return fail(drainTimeoutMessage(result.running, result.waitedMs).replace(/`prdash start`/g, '`prdash upgrade`').replace('prdash start --drain-timeout', 'prdash upgrade --drain-timeout'));
    case 'migration-failed':
      return fail(`${result.error.message}\nThe service and the worker are stopped.`);
  }
}

const when = (ms: number): string => new Date(ms).toISOString().replace('T', ' ').replace(/:\d\d\.\d+Z$/, ' UTC');

/** Undo an upgrade with the backup taken before it. Needs --yes: whatever happened since is not in the backup. */
async function rollback(args: string[]): Promise<void> {
  const backups = listBackups(dataDir);
  if (args.includes('--list')) {
    if (backups.length === 0) return out(`No backups in ${join(dataDir, 'backups')}.`);
    for (const b of backups) out(`${b.name}  schema ${b.schema}  version ${b.appVersion ?? 'unknown'}  ${when(b.takenAt)}`);
    return;
  }
  const at = args.indexOf('--backup');
  const named = at < 0 ? undefined : args[at + 1];
  if (at >= 0 && (named === undefined || named.startsWith('--'))) return fail('--backup takes a backup file name; list them with `prdash rollback --list`.');
  const target = named === undefined ? backups[0] : backups.find((b) => b.name === named);
  if (!args.includes('--yes')) {
    return fail(
      target === undefined
        ? `There is no ${named === undefined ? 'backup' : `backup ${named}`} to go back to in ${join(dataDir, 'backups')}. Nothing was changed.`
        : `This replaces the database with ${target.name} (schema ${target.schema}, written by version ${target.appVersion ?? 'unknown'}, ${when(target.takenAt)}). ` +
            'Anything you did in PR Review Dash after that moment is not in it; the database you have now is kept beside it, not deleted. Add --yes to confirm. Nothing was changed.',
    );
  }
  await stopProcesses();
  try {
    const r = rollbackToBackup({ dataDir, now: Date.now, ...(named === undefined ? {} : { backup: named }) });
    out(`Restored the database from ${r.backupPath} (schema ${r.schema}).`);
    out(`The database you had is kept as ${r.keptAs}.`);
    out(r.appVersion === undefined ? 'Install the version you were running before the upgrade, then run `prdash start`.' : `Install version ${r.appVersion} (for example \`npm install -g prdash@${r.appVersion}\`), then run \`prdash start\`.`);
  } catch (e) {
    if (e instanceof RollbackError) return fail(`${e.message}\nThe service and the worker are stopped; \`prdash start\` brings them back.`);
    throw e;
  }
}

/** The newest rotated file of each process, last `n` lines, oldest first. `--follow` keeps printing new lines. */
async function logs(args: string[]): Promise<void> {
  const n = Number(args[args.indexOf('-n') + 1] || 50) || 50;
  const follow = args.includes('-f') || args.includes('--follow');
  const dir = logsDir(dataDir);
  const newest = (name: string): string | undefined =>
    existsSync(dir)
      ? readdirSync(dir)
          .filter((f) => f.startsWith(name) && f.endsWith('.log'))
          .map((f) => join(dir, f))
          .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]
      : undefined;
  const files = (['prdash-service', 'prdash-worker'] as const).flatMap((name) => {
    const f = newest(name);
    return f ? [{ name, file: f, pos: statSync(f).size }] : [];
  });
  if (files.length === 0) return fail(`No logs yet in ${dir}.`);
  for (const f of files) {
    const lines = readFileSync(f.file, 'utf8').split('\n').filter(Boolean).slice(-n);
    for (const line of lines) out(`${f.name.replace('prdash-', '')} ${line}`);
  }
  if (!follow) return;
  for (;;) {
    await sleep(500);
    for (const f of files) {
      const size = statSync(f.file).size;
      if (size <= f.pos) continue;
      const buf = Buffer.alloc(size - f.pos);
      const fd = openSync(f.file, 'r');
      try {
        readSync(fd, buf, 0, buf.length, f.pos);
      } finally {
        closeSync(fd);
      }
      f.pos = size;
      for (const line of buf.toString('utf8').split('\n').filter(Boolean)) out(`${f.name.replace('prdash-', '')} ${line}`);
    }
  }
}

/** Pause all: one file, read by the worker before every lease, so it works with the service down. Running agent jobs are cancelled. */
function pauseAll(paused: boolean): void {
  if (isPaused(dataDir) === paused) out(paused ? 'Background work is already paused.' : 'Background work is not paused.');
  else {
    setPaused(dataDir, paused);
    out(paused ? 'Background work paused. Running agent reviews are being stopped. Run `prdash resume` to continue.' : 'Background work resumed.');
  }
}

/** Resume also closes the cost breaker, if it had stopped automatic review: `prdash resume` is the one "carry on" command. */
async function resume(): Promise<void> {
  pauseAll(false);
  const result = await resumeAutoReview({ dataDir, now: Date.now });
  if (result.wasOpen) out(`Automatic reviews resumed. They had stopped: ${result.reason}.`);
}

const autostartDeps = (): AutostartDeps => ({
  platform: process.platform,
  home: homedir(),
  launchd: createRealLaunchd(process.getuid?.() ?? 0),
  systemd: createRealSystemd(),
  taskScheduler: createRealTaskScheduler(join(dataDir, 'run')),
  ...(process.env['XDG_CONFIG_HOME'] ? { configHome: process.env['XDG_CONFIG_HOME'] } : {}),
  ...(process.env['USERNAME'] ? { windowsUser: process.env['USERDOMAIN'] ? `${process.env['USERDOMAIN']}\\${process.env['USERNAME']}` : process.env['USERNAME'] } : {}),
  nodePath: process.execPath,
  repoRoot: fileURLToPath(new URL('../../../', import.meta.url)),
  launcher: fileURLToPath(import.meta.url),
  dataDir,
  dataDirIsDefault: (process.env['PRDASH_HOME'] ?? '') === '',
  uid: process.getuid?.() ?? 0,
});

const WHAT = { launchd: 'a launchd agent', systemd: 'a systemd user unit', task: 'a Task Scheduler task' } as const;

/** Start at login (opt-in): one launchd agent, systemd user unit or Task Scheduler task for this user, said plainly, undone by `off`. */
async function autostart(args: string[]): Promise<void> {
  const [what] = args;
  if (what !== 'on' && what !== 'off' && what !== 'status') return fail('Usage: prdash autostart <on|off|status>');
  const deps = autostartDeps();
  try {
    if (what === 'on') {
      const r = await autostartOn(deps);
      out(r.changed
        ? `PR Review Dash will now start when you log in. This added ${WHAT[r.kind]} outside the data folder: ${r.entry}\nUndo it with \`prdash autostart off\`.${r.kind === 'task' ? '\nStart at login on Windows is best effort: tell us if it does not start.' : ''}`
        : `Start at login is already on (${r.entry}).`);
    } else if (what === 'off') {
      out(offMessage(await autostartOff(deps)));
    } else {
      const s = await autostartStatus(deps);
      out(!s.supported ? 'Start at login: not supported on this system (macOS, Linux with systemd and Windows only).' : s.installed ? `Start at login: on${s.loaded ? '' : ' (installed but not active; run `prdash autostart on` again)'}. ${s.kind === 'task' ? 'Task' : 'File'}: ${s.entry}` : 'Start at login: off');
    }
  } catch (e) {
    if (e instanceof UnsupportedPlatformError) return fail(e.message);
    return fail(e instanceof Error ? e.message : String(e));
  }
}

const offMessage = (r: Awaited<ReturnType<typeof autostartOff>>): string =>
  r.removed ? `Start at login is off; removed ${r.entry}.` : r.notOurs ? `${r.entry} was not installed by PR Review Dash, so it was left alone.` : 'Start at login was not on.';

/** Stop everything and take the login entry away. Keeps the data folder. */
async function disable(): Promise<void> {
  await stop();
  out(offMessage(await autostartOff(autostartDeps())));
  out(`Your data is untouched in ${dataDir}. Run \`prdash start\` to use PR Review Dash again.`);
}

/** Disable, and optionally remove the data folder: only with both --remove-data and --yes. The program itself is the package manager's to remove. */
async function uninstall(args: string[]): Promise<void> {
  const removeData = args.includes('--remove-data');
  if (removeData && !args.includes('--yes')) {
    return fail(`--remove-data deletes everything in ${dataDir}: settings, drafts, history, Activity and logs. It cannot be undone. Add --yes to confirm. Nothing was changed.`);
  }
  await stop();
  out(offMessage(await autostartOff(autostartDeps())));
  if (removeData) {
    try {
      out(removeDataDir(dataDir, { home: homedir() }).removed ? `Removed ${dataDir}.` : `There was no data folder at ${dataDir}.`);
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e));
    }
  } else {
    out(`Your data is untouched in ${dataDir}. To remove it too, run \`prdash uninstall --remove-data --yes\`.`);
  }
  out('To remove the program itself, use the package manager you installed it with (for example `npm uninstall -g prdash`).');
}

/** Open the running app in the browser. The token is never printed and never in a URL: the browser gets a one-time launch code. */
async function open(args: string[]): Promise<void> {
  const result = await openApp({ dataDir, now: Date.now, opener: createRealOpener(process.platform, process.env), print: args.includes('--print') });
  switch (result.kind) {
    case 'opened':
      return out('Opened PR Review Dash in your browser.');
    case 'printed':
      return out(`${result.url}\nThis address works once, for a minute: open it in the browser you want. It does not contain your token.`);
    case 'failed':
      return fail(`${result.error}.\nOpen this address in a browser yourself; it works once, for a minute, and does not contain your token:\n${result.url}`);
    case 'not-running':
      return fail('PR Review Dash is not running. Run `prdash start` first.');
    case 'no-token':
      return fail('PR Review Dash is running but its token file is missing. Run `prdash stop`, then `prdash start`.');
  }
}

/**
 * A support bundle for this machine: recent logs, the Activity tail, versions, settings (credential references only) and the
 * sections manifest, redacted and with names hidden unless `--include-names`. Written to a folder and a .tar.gz; nothing is sent.
 */
async function diag(args: string[]): Promise<void> {
  const value = (flag: string): string | undefined => {
    const at = args.indexOf(flag);
    return at < 0 ? undefined : args[at + 1];
  };
  const hours = value('--hours') === undefined ? undefined : Number(value('--hours'));
  if (hours !== undefined && (!Number.isFinite(hours) || hours <= 0)) return fail('--hours takes a number of hours, for example `prdash diag --hours 48`.');
  if (args.includes('--out') && (value('--out') === undefined || value('--out')?.startsWith('--') === true)) return fail('--out takes a folder, for example `prdash diag --out ~/Desktop`.');
  const { writeDiagnostics } = await import('../diag.js');
  const { settingKeys } = await import('../registrations.js');
  try {
    const out_ = value('--out');
    const result = await writeDiagnostics({
      dataDir,
      repoRoot: fileURLToPath(new URL('../../../', import.meta.url)),
      ...(out_ === undefined ? {} : { outDir: out_ }),
      now: Date.now(),
      homeDir: homedir(),
      settingKeys,
      ...(hours === undefined ? {} : { hours }),
      includeNames: args.includes('--include-names'),
    });
    out(`Diagnostics bundle: ${result.archive}`);
    out(`The same files are in ${result.dir}. Look through them before you share them; nothing was sent anywhere.`);
    out(args.includes('--include-names') ? 'Organisation, project and repository names are included, as you asked. Secrets and your home folder are removed.' : `Secrets and your home folder are removed, and ${result.pseudonyms} organisation, project and repository names are replaced (org-1, repo-1). Add --include-names to keep them.`);
  } catch (e) {
    if (e instanceof Error && e.name === 'DiagnosticsSecretError') return fail(e.message);
    throw e;
  }
}

/** Queue one manual review of a pull request and print its job id. The review runs in the worker, in a worktree, and posts nothing. */
async function runReview(args: string[]): Promise<void> {
  const value = (flag: string): string | undefined => {
    const at = args.indexOf(flag);
    return at < 0 ? undefined : args[at + 1];
  };
  const flagValues = new Set(['--engine', '--model'].flatMap((f) => (value(f) === undefined ? [] : [value(f) as string])));
  const pr = args.find((a) => !a.startsWith('--') && !flagValues.has(a));
  // No pull request: foreground mode, the service and the worker in this one process, with no PM2 (the same as `npm start`).
  if (args.length === 0) {
    await import('./foreground.js');
    return;
  }
  if (pr === undefined) return fail('Usage: prdash run [<pull request> [--engine ID] [--model NAME]]\nWith no pull request, `prdash run` runs the service and the worker in this terminal, without PM2.\nFor example: prdash run acme/api#101, prdash run ado:dev.azure.com/org/project/repo#12, or the address of the pull request.');
  const { queueManualReview, ManualReviewError } = await import('../sections/service/manual-review.js');
  const { engines } = await import('../registrations.js');
  try {
    const engineId = value('--engine');
    const model = value('--model');
    const r = await queueManualReview({ dataDir, now: Date.now, engines, pr, ...(engineId === undefined ? {} : { engineId }), ...(model === undefined ? {} : { model }) });
    out(`${r.alreadyQueued ? 'Already queued' : 'Queued'}: ${r.jobId} (${r.pr.repo}#${r.pr.number}, ${r.engineId}, model ${r.model})`);
    if (r.paused) out('Background work is paused, so it will start after `prdash resume`.');
    else out('It runs as soon as the worker is free, even outside active hours, because you asked for it. Nothing is posted anywhere.');
  } catch (e) {
    if (e instanceof ManualReviewError) return fail(e.message);
    throw e;
  }
}

function status(): void {
  out(describeVersions({ appVersion: APP_VERSION, check: currentCheck() }));
  out(formatStatus(readStatus({ dataDir, now: Date.now })));
}

const [command, ...rest] = process.argv.slice(2);
// Foreground mode keeps this process running: the service and the worker it started end it on Ctrl-C.
const foreground = command === 'run' && rest.length === 0;
switch (command) {
  case 'start':
    await start(rest);
    break;
  case 'stop':
    await stop();
    break;
  case 'open':
    await open(rest);
    break;
  case 'diag':
    await diag(rest);
    break;
  case 'run':
    await runReview(rest);
    break;
  case 'upgrade':
    await upgrade(rest);
    break;
  case 'rollback':
    await rollback(rest);
    break;
  case 'version':
  case '--version':
  case '-v':
    out(describeVersions({ appVersion: APP_VERSION, check: currentCheck() }));
    break;
  case 'logs':
    await logs(rest);
    break;
  case 'pause':
    pauseAll(true);
    break;
  case 'resume':
    await resume();
    break;
  case 'autostart':
    await autostart(rest);
    break;
  case 'disable':
    await disable();
    break;
  case 'uninstall':
    await uninstall(rest);
    break;
  case 'status':
    status();
    break;
  default:
    fail('Usage: prdash <start [--drain-timeout SECONDS]|stop|open [--print]|run [<pr> [--engine ID] [--model NAME]]|diag [--out DIR] [--hours N] [--include-names]|upgrade [--drain-timeout SECONDS]|rollback [--list|--backup NAME] [--yes]|version|status|pause|resume|autostart on|off|status|disable|uninstall [--remove-data --yes]|logs [-n N] [-f]>');
}
if (!foreground) process.exit(0);
