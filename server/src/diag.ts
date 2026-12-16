import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Principal, SettingsRegistry } from '@prdash/contracts';
import { buildDiagnosticsBundle, createActivity, type DiagnosticsResult, type Names, type SettingValue } from './sections/activity/index.js';
import { logsDir } from './sections/service/data-dir.js';
import { readStatus } from './sections/service/status.js';
import { MIGRATIONS, createSqliteActivityStore, createSqliteSettingsStore, createUlids, openExistingDatabase, readDatabaseVersions, readPrincipalId } from './sections/storage/index.js';
import { APP_VERSION } from './version.js';

/**
 * `prdash diag` (ADR-0020, AC-F13-4.3): gathers what a support bundle needs from this machine's data folder (the recent logs,
 * the Activity tail, versions, settings with credential references only, and the sections manifest) and gives it to
 * `buildDiagnosticsBundle`, which redacts, hides the home folder, pseudonymizes names unless the person opts in, scans the
 * result for token-shaped values and only then writes. Nothing is uploaded and the launch token is never read.
 */

export interface DiagDeps {
  dataDir: string;
  /** Where `sections.json` is (the checkout, or the installed release; a release without it says so in the bundle). */
  repoRoot: string;
  /** The bundle goes to `<outDir>/prdash-diagnostics-<stamp>` and its `.tar.gz`. Default `<dataDir>/diagnostics`. */
  outDir?: string;
  now: number;
  homeDir: string;
  settingKeys: SettingsRegistry;
  appVersion?: string;
  /** How far back the logs and Activity go. Default 24. */
  hours?: number;
  /** Keep organisation, project and repository names. The person's opt-in to share them. */
  includeNames?: boolean;
  node?: string;
  platform?: string;
  arch?: string;
}

const MAX_LOG_LINES = 5_000;
const MAX_ACTIVITY = 1_000;
const MAX_LOG_FILES = 10;

/** Organisation, project and repository names in scope keys (`gh:github.com/acme/api`) and subjects (`…/api#7`). */
export function namesFromScopes(scopes: readonly string[]): Names {
  const orgs = new Set<string>();
  const repos = new Set<string>();
  for (const s of scopes) {
    const m = /^(?:gh|ado):[^/]+\/([^#]+)/.exec(s);
    if (m === null) continue;
    const [org, ...rest] = (m[1] as string).split('/').filter(Boolean);
    if (org !== undefined) orgs.add(org);
    for (const r of rest) repos.add(r);
  }
  return { orgs: [...orgs], repos: [...repos] };
}

/** The newest log files, oldest first, as lines; a JSON line older than `from` is dropped, anything else is kept. */
function recentLogLines(dataDir: string, from: number): string[] {
  const dir = logsDir(dataDir);
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.log'))
    .map((f) => ({ path: join(dir, f), mtime: statSync(join(dir, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime)
    .slice(0, MAX_LOG_FILES)
    .reverse();
  const lines: string[] = [];
  for (const f of files) {
    for (const line of readFileSync(f.path, 'utf8').split('\n')) {
      if (line === '') continue;
      if (line.startsWith('{')) {
        try {
          const time = (JSON.parse(line) as { time?: unknown }).time;
          if (typeof time === 'number' && time < from) continue;
        } catch {
          /* not JSON after all: keep the line */
        }
      }
      lines.push(line);
    }
  }
  return lines.slice(-MAX_LOG_LINES);
}

export async function writeDiagnostics(deps: DiagDeps): Promise<DiagnosticsResult> {
  const period = { from: deps.now - (deps.hours ?? 24) * 3_600_000, to: deps.now };
  const dbPath = join(deps.dataDir, 'review-queue.db');
  const found = readDatabaseVersions(dbPath);

  let activity: Awaited<ReturnType<ReturnType<typeof createActivity>['query']['list']>> = [];
  let settings: SettingValue[] = [];
  const scopes: string[] = [];
  const db = found === undefined || found.schema === 0 ? undefined : openExistingDatabase(dbPath);
  if (db !== undefined) {
    try {
      const principal: Principal = { id: readPrincipalId(db), kind: 'local' };
      const clock = { now: () => deps.now, localDay: (at: number = deps.now) => new Date(at).toISOString().slice(0, 10) };
      const store = createSqliteActivityStore(db);
      activity = await createActivity({ store, clock, ids: { ulid: createUlids({ now: () => deps.now }) } }).query.list(principal, { from: period.from, to: period.to, limit: MAX_ACTIVITY });
      const overrides = await createSqliteSettingsStore(db).listAll(principal.id);
      settings = overrides.map((o) => ({ key: o.key, value: o.value, scope: o.scopeKey, secretRef: deps.settingKeys.get(o.key)?.secretRef === true }));
      scopes.push(...overrides.map((o) => o.scopeKey), ...activity.flatMap((e) => (e.subject === undefined ? [] : [e.subject])));
    } finally {
      db.close();
    }
  }

  const sectionsFile = join(deps.repoRoot, 'sections.json');
  const status = readStatus({ dataDir: deps.dataDir, now: () => deps.now });
  return buildDiagnosticsBundle({
    outDir: deps.outDir ?? join(deps.dataDir, 'diagnostics'),
    now: deps.now,
    period,
    logs: recentLogLines(deps.dataDir, period.from),
    activity,
    versions: {
      app: deps.appVersion ?? APP_VERSION,
      node: deps.node ?? process.version.replace(/^v/, ''),
      platform: deps.platform ?? process.platform,
      arch: deps.arch ?? process.arch,
      database: found === undefined ? { exists: false } : { exists: true, schema: found.schema, knownSchema: MIGRATIONS.length, ...(found.appVersion === undefined ? {} : { lastOpenedBy: found.appVersion }) },
      service: status.service,
      worker: status.worker,
      paused: status.paused,
      queue: status.queue,
    },
    settings,
    manifest: existsSync(sectionsFile) ? readFileSync(sectionsFile, 'utf8') : { available: false },
    homeDir: deps.homeDir,
    names: namesFromScopes(scopes),
    pseudonymize: deps.includeNames !== true,
  });
}
