import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Principal, Ulid } from '@prdash/contracts';
import { scenarioFromArg } from '@prdash/mock-shared';
import { computeBaseline, createScenarioFactsSource, toCsv, type BaselineConfig, type BaselineReport, type Calendar, type ReviewFactsSource } from './sections/metrics/index.js';
import {
  DEFAULT_BUSINESS_HOURS, GLOBAL, activeMsBetween, createKeyScopeTree, createSettings, createSettingsRegistry, createMemorySettingsStore, createTimeModel, detectEnvironment, registerTimeSettings,
  type Day, type Detected, type SettingsStore, type Window,
} from './sections/settings/index.js';
import { createSqliteSettingsStore, createUlids, openExistingDatabase, readPrincipalId } from './sections/storage/index.js';
import { APP_VERSION } from './version.js';

/**
 * `npm run baseline` (#147): a read-only local report of how review flows today, from platform timestamps, with a coverage
 * line (docs/research/review-benchmarks.md section 4). Business hours come from the settings keys `time.businessHours`,
 * `time.timeZone` and `time.holidays`, so the figures count waiting the way the rest of the app does. It sends nothing
 * anywhere: it reads a source and writes two files.
 *
 * The source is the mock scenario for now. The synced data replaces it through the same `ReviewFactsSource` port once the
 * sync section exists; `--source live` says so rather than pretending.
 */

export interface Io {
  out(text: string): void;
  err(text: string): void;
}

const USAGE = `Usage: npm run baseline -- [options]
  --source mock|live     where the pull request data comes from (default mock; live needs the synced data, not built yet)
  --scenario NAME|FILE   the mock scenario (default: default)
  --config FILE          teams, agent logins and limits (see server/src/sections/metrics/baseline.config.example.json)
  --run-date YYYY-MM-DD  the window is the 90 days ending at 00:00 UTC on this date (default: the scenario's date, or today)
  --out DIR              where baseline-<date>.json and .csv go (default baseline-results)
  --json                 print the JSON instead of the coverage line
Business hours and the time zone come from your settings (time.businessHours, time.timeZone, time.holidays); a team in the
config may override them with "calendar": { "timeZone", "days", "start", "end" }.`;

export const calendarFromWindow = (w: Window): Calendar => {
  const [sh, sm] = w.start.split(':').map(Number) as [number, number];
  const [eh, em] = w.end.split(':').map(Number) as [number, number];
  const dayMs = Math.max(0, (eh * 60 + em - (sh * 60 + sm)) * 60_000);
  return { id: `${w.timeZone} ${w.days.join(',')} ${w.start}-${w.end} holidays:${w.holidays?.length ?? 0}`, dayMs, businessMs: (a, b) => activeMsBetween(a, b, w) };
};

/** The business window from settings: the user's own database when there is one, else the defaults. */
export async function businessWindowFromSettings(dataDir: string, detected: Detected = detectEnvironment()): Promise<Window> {
  const registry = createSettingsRegistry();
  registerTimeSettings(registry, detected);
  const clock = { now: Date.now, localDay: () => '' };
  const db = openExistingDatabase(join(dataDir, 'review-queue.db'));
  try {
    let principal: Principal = { id: 'baseline' as Ulid, kind: 'local' };
    let store: SettingsStore = createMemorySettingsStore();
    let fromDb = false;
    if (db) {
      try {
        principal = { id: readPrincipalId(db), kind: 'local' };
        store = createSqliteSettingsStore(db);
        fromDb = true;
      } catch {
        // No principal yet (the app never ran) or an older schema: the defaults are the honest answer.
      }
    }
    const settings = createSettings({ registry, store, tree: createKeyScopeTree(), clock, ids: { ulid: createUlids({ now: Date.now }) } });
    const time = createTimeModel(settings);
    try {
      return await time.businessWindow(GLOBAL, principal);
    } catch (e) {
      if (!fromDb) throw e;
      const fallback = createSettings({ registry, store: createMemorySettingsStore(), tree: createKeyScopeTree(), clock, ids: { ulid: createUlids({ now: Date.now }) } });
      return createTimeModel(fallback).businessWindow(GLOBAL, { id: 'baseline' as Ulid, kind: 'local' });
    }
  } finally {
    db?.close();
  }
}

interface FileConfig extends BaselineConfig {
  teams: (BaselineConfig['teams'][number] & { calendar?: { timeZone?: string; days?: Day[]; start?: string; end?: string } })[];
}

export interface RunOptions {
  source: ReviewFactsSource;
  config: FileConfig;
  runDate: string;
  /** The business window in force, from settings. */
  business: Window | null;
}

export async function buildBaseline(o: RunOptions): Promise<BaselineReport> {
  const facts = await o.source.load({ start: Date.parse(`${o.runDate}T00:00:00Z`) - (o.config.windowDays ?? 90) * 86_400_000, end: Date.parse(`${o.runDate}T00:00:00Z`) });
  return computeBaseline({
    facts,
    sourceId: o.source.id,
    config: o.config,
    runDate: o.runDate,
    toolVersion: APP_VERSION,
    calendarFor(team) {
      const own = o.config.teams.find((t) => t.team === team)?.calendar;
      const base = o.business;
      if (own === undefined && base === null) return null;
      if (base === null && (own?.timeZone === undefined || own.days === undefined || own.start === undefined || own.end === undefined)) return null;
      return calendarFromWindow({ timeZone: own?.timeZone ?? base?.timeZone ?? 'UTC', days: own?.days ?? base?.days ?? DEFAULT_BUSINESS_HOURS.days, start: own?.start ?? base?.start ?? DEFAULT_BUSINESS_HOURS.start, end: own?.end ?? base?.end ?? DEFAULT_BUSINESS_HOURS.end, ...(base?.holidays === undefined ? {} : { holidays: base.holidays }) });
    },
  });
}

const fail = (io: Io, text: string): number => (io.err(`${text}\n`), 1);

export async function main(argv: readonly string[], io: Io, env: { dataDir: string; today: () => string }): Promise<number> {
  let v;
  try {
    v = parseArgs({
      args: [...argv],
      allowPositionals: false,
      options: { source: { type: 'string' }, scenario: { type: 'string' }, config: { type: 'string' }, 'run-date': { type: 'string' }, out: { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean' } },
    }).values;
  } catch (e) {
    return fail(io, `${e instanceof Error ? e.message : String(e)}\n${USAGE}`);
  }
  if (v.help === true) return (io.out(`${USAGE}\n`), 0);
  if ((v.source ?? 'mock') === 'live') return fail(io, 'A live baseline needs the synced pull request data, which is not built yet. Use --source mock to try the report on the mock scenario.');
  if ((v.source ?? 'mock') !== 'mock') return fail(io, `--source must be mock or live, not "${v.source}".`);

  const scenario = scenarioFromArg(v.scenario) as { now?: string };
  let config: FileConfig = { teams: [], minCell: 1 }; // synthetic data: every cell shown. A config sets its own minimum.
  if (v.config !== undefined) {
    try {
      config = JSON.parse(readFileSync(v.config, 'utf8')) as FileConfig;
    } catch (e) {
      return fail(io, `Cannot read ${v.config}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const runDate = v['run-date'] ?? (scenario.now !== undefined ? scenario.now.slice(0, 10) : env.today());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(runDate)) return fail(io, `--run-date must be YYYY-MM-DD, not "${runDate}".`);

  let report: BaselineReport;
  try {
    report = await buildBaseline({ source: createScenarioFactsSource(scenario), config, runDate, business: await businessWindowFromSettings(env.dataDir) });
  } catch (e) {
    return fail(io, e instanceof Error ? e.message : String(e));
  }
  const outDir = resolve(v.out ?? 'baseline-results');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, `baseline-${runDate}.json`), `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(join(outDir, `baseline-${runDate}.csv`), toCsv(report));
  io.out(v.json === true ? `${JSON.stringify(report, null, 2)}\n` : `${report.coverage_line}\nWritten to ${outDir}/baseline-${runDate}.json and .csv\n`);
  return 0;
}
