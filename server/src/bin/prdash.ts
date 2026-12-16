import { existsSync, readFileSync, readdirSync, rmSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { MigrationFailedError, MIGRATIONS, NewerDatabaseError, openStorage, pendingMigrations } from '../sections/storage/index.js';
import { logsDir, resolveDataDir, serviceInfoPath } from '../sections/service/data-dir.js';
import { UnsupportedPlatformError, autostartOff, autostartOn, autostartStatus, createRealLaunchd, removeDataDir, type AutostartDeps } from '../sections/service/autostart.js';
import { drainBeforeMigrate } from '../sections/service/drain.js';
import { resumeAutoReview } from '../sections/service/auto-review.js';
import { isPaused, setPaused } from '../sections/service/pause.js';
import { formatStatus, readStatus } from '../sections/service/status.js';
import { APP_VERSION } from '../version.js';

/**
 * The `prdash` launcher (ADR-0020): the only code that imports `pm2`. PM2 is AGPL-3.0, so it is a pinned local
 * dependency, driven unmodified through its public API with the repo's `ecosystem.config.cjs`, and never linked
 * into the rest of the app (docs/practices/dependencies-and-licences.md). It gets its own PM2 home under the data
 * dir, so it never touches a PM2 the user runs for something else.
 */

const dataDir = resolveDataDir(process.env);
process.env['PM2_HOME'] ??= join(dataDir, 'pm2');
const { default: pm2 } = (await import('pm2')) as { default: typeof import('pm2') };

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

interface ServiceInfo { pid: number; url: string }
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

async function start(args: string[]): Promise<void> {
  const at = args.indexOf('--drain-timeout');
  const seconds = at < 0 ? DEFAULT_DRAIN_SECONDS : Number(args[at + 1]);
  if (!Number.isFinite(seconds) || seconds < 0) return fail('--drain-timeout takes a number of seconds, for example `prdash start --drain-timeout 600`.');

  // A running worker is asked to drain before the database changes under it (ADR-0009): it stops taking work and the
  // reviews it is running finish. If they do not finish in time nothing is touched, and the worker carries on.
  let drained = false;
  if (pendingMigrations(join(dataDir, 'review-queue.db'), MIGRATIONS) > 0) {
    const result = await drainBeforeMigrate({ dataDir, now: Date.now, timeoutMs: seconds * 1000, say: out });
    if (result.kind === 'timeout') {
      return fail(
        `${result.running} review${result.running === 1 ? ' is' : 's are'} still running after ${Math.round(result.waitedMs / 1000)} s, so the database was not upgraded and nothing was changed; the worker carries on. ` +
          `Wait for ${result.running === 1 ? 'it' : 'them'} to finish and run \`prdash start\` again, allow longer with \`prdash start --drain-timeout 600\`, or run \`prdash stop\` first (a stopped review is recovered the next time it starts).`,
      );
    }
    drained = result.kind === 'drained';
  }

  // Migrate first, here and only here: a failed migration is restored from its backup and reported before any
  // process starts (ADR-0010). The service and the worker refuse a database that is not current.
  try {
    const { db, from, to } = await openStorage({ dataDir, migrations: MIGRATIONS, appVersion: APP_VERSION, now: Date.now });
    db.close();
    if (from !== to) out(`Upgraded the database from version ${from} to ${to}. The backup is in ${join(dataDir, 'backups')}.`);
  } catch (e) {
    if (e instanceof MigrationFailedError || e instanceof NewerDatabaseError) return fail(e.message);
    throw e;
  }

  await connect();
  try {
    // The worker that drained is the old one, still waiting; start both afresh on the upgraded database.
    if (drained) for (const name of APPS) await call((cb) => pm2.delete(name, cb as never)).catch(() => undefined);
    if ((await running()).length === APPS.length && readInfo()) {
      out(`PR Review Dash is already running: ${readInfo()?.url}`);
      return;
    }
    rmSync(serviceInfoPath(dataDir), { force: true });
    await call((cb) => pm2.start(ecosystem, cb as never));
    for (let i = 0; i < 200; i++) {
      const info = readInfo();
      if (info) {
        out(`PR Review Dash: ${info.url}`);
        return;
      }
      await sleep(150);
    }
    fail(`The service did not start. Look in ${logsDir(dataDir)} and run \`prdash logs\`.`);
  } finally {
    pm2.disconnect();
  }
}

async function stop(): Promise<void> {
  await connect();
  try {
    for (const name of APPS) await call((cb) => pm2.delete(name, cb as never)).catch(() => undefined);
    // The daemon is this app's own (its PM2 home is under the data dir); leave none behind.
    await call((cb) => pm2.killDaemon(cb as never)).catch(() => undefined);
  } finally {
    pm2.disconnect();
  }
  rmSync(serviceInfoPath(dataDir), { force: true });
  out('PR Review Dash stopped.');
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
  nodePath: process.execPath,
  repoRoot: fileURLToPath(new URL('../../../', import.meta.url)),
  launcher: fileURLToPath(import.meta.url),
  dataDir,
  dataDirIsDefault: (process.env['PRDASH_HOME'] ?? '') === '',
  uid: process.getuid?.() ?? 0,
});

/** Start at login (opt-in): one launchd agent on macOS, said plainly, undone by `off`. */
async function autostart(args: string[]): Promise<void> {
  const [what] = args;
  if (what !== 'on' && what !== 'off' && what !== 'status') return fail('Usage: prdash autostart <on|off|status>');
  const deps = autostartDeps();
  try {
    if (what === 'on') {
      const r = await autostartOn(deps);
      out(r.changed
        ? `PR Review Dash will now start when you log in. This added one file outside the data folder: ${r.plistPath}\nUndo it with \`prdash autostart off\`.`
        : `Start at login is already on (${r.plistPath}).`);
    } else if (what === 'off') {
      out(offMessage(await autostartOff(deps)));
    } else {
      const s = await autostartStatus(deps);
      out(!s.supported ? 'Start at login: not supported on this system yet (macOS only so far).' : s.installed ? `Start at login: on${s.loaded ? '' : ' (installed but not loaded; run `prdash autostart on` again)'}. File: ${s.plistPath}` : 'Start at login: off');
    }
  } catch (e) {
    if (e instanceof UnsupportedPlatformError) return fail(e.message);
    throw e;
  }
}

const offMessage = (r: Awaited<ReturnType<typeof autostartOff>>): string =>
  r.removed ? `Start at login is off; removed ${r.plistPath}.` : r.notOurs ? `${r.plistPath} was not installed by PR Review Dash, so it was left alone.` : 'Start at login was not on.';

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

function status(): void {
  out(formatStatus(readStatus({ dataDir, now: Date.now })));
}

const [command, ...rest] = process.argv.slice(2);
switch (command) {
  case 'start':
    await start(rest);
    break;
  case 'stop':
    await stop();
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
    fail('Usage: prdash <start [--drain-timeout SECONDS]|stop|status|pause|resume|autostart on|off|status|disable|uninstall [--remove-data --yes]|logs [-n N] [-f]>');
}
process.exit(0);
