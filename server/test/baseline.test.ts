import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Principal } from '@prdash/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { buildBaseline, businessWindowFromSettings, calendarFromWindow, main } from '../src/baseline.js';
import { createScenarioFactsSource } from '../src/sections/metrics/index.js';
import { GLOBAL, TIME_KEYS, createKeyScopeTree, createSettings, createSettingsRegistry, registerTimeSettings } from '../src/sections/settings/index.js';
import { MIGRATIONS, createSqliteSettingsStore, createUlids, openStorage, readPrincipalId } from '../src/sections/storage/index.js';
import { loadScenario } from '@prdash/mock-shared';

// `npm run baseline` (#147): the report against the mock scenario, with business hours read from the settings keys.
// Fixed run dates and a fixed detected zone, so every figure is exact on any machine.

const dirs: string[] = [];
afterEach(() => { while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true }); });
const tmp = (): string => { const d = mkdtempSync(join(tmpdir(), 'prdash-baseline-')); dirs.push(d); return d; };
const NEW_YORK = { timeZone: 'America/New_York', locale: 'en-US' };

function cli(argv: string[], dataDir = tmp()) {
  let out = '';
  let err = '';
  return main(argv, { out: (t) => (out += t), err: (t) => (err += t) }, { dataDir, today: () => '2026-12-16' }).then((code) => ({ code, out, err }));
}

describe('business hours come from the settings keys', () => {
  it('are 09:00-17:00 Monday to Friday in the detected zone when nothing is set (no database yet)', async () => {
    const w = await businessWindowFromSettings(tmp(), NEW_YORK);
    expect(w).toEqual({ timeZone: 'America/New_York', days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '09:00', end: '17:00', holidays: [] });
  });

  it('follow what the user set: time.businessHours, time.timeZone and time.holidays', async () => {
    const dir = tmp();
    const { db } = await openStorage({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.0.1', now: () => Date.UTC(2026, 11, 16) });
    const registry = createSettingsRegistry();
    registerTimeSettings(registry, NEW_YORK);
    const who: Principal = { id: readPrincipalId(db), kind: 'local' };
    const settings = createSettings({ registry, store: createSqliteSettingsStore(db), tree: createKeyScopeTree(), clock: { now: () => Date.UTC(2026, 11, 16), localDay: () => '2026-12-16' }, ids: { ulid: createUlids({ now: () => Date.UTC(2026, 11, 16) }) } });
    await settings.set(TIME_KEYS.businessHours, GLOBAL, { days: ['mon', 'tue', 'wed', 'thu'], start: '08:00', end: '16:00' }, who);
    await settings.set(TIME_KEYS.timeZone, GLOBAL, 'Europe/London', who);
    await settings.set(TIME_KEYS.holidays, GLOBAL, { id: '2026-12-25' }, who, '2026-12-25');
    db.close();
    expect(await businessWindowFromSettings(dir, NEW_YORK)).toEqual({ timeZone: 'Europe/London', days: ['mon', 'tue', 'wed', 'thu'], start: '08:00', end: '16:00', holidays: ['2026-12-25'] });
  });

  it('turn into a calendar that counts only business time, in the zone and across the weekend', () => {
    const cal = calendarFromWindow({ timeZone: 'America/New_York', days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '09:00', end: '17:00' });
    expect(cal.dayMs).toBe(8 * 3_600_000);
    // Fri 16:00 ET to Mon 10:00 ET is two business hours.
    expect(cal.businessMs(Date.parse('2026-12-18T21:00:00Z'), Date.parse('2026-12-21T15:00:00Z'))).toBe(2 * 3_600_000);
  });
});

describe('the report', () => {
  const scenario = loadScenario('default');
  const window = { timeZone: 'America/New_York', days: ['mon', 'tue', 'wed', 'thu', 'fri'] as ('mon' | 'tue' | 'wed' | 'thu' | 'fri')[], start: '09:00', end: '17:00' };
  const config = { teams: [{ team: 'Web', repos: ['contoso/web-app'] }, { team: 'Billing', repos: ['contoso/billing-api', 'contoso/Billing Platform/'] }], minCell: 1 };

  it('measures the mock scenario in business hours as well as wall-clock', async () => {
    const r = await buildBaseline({ source: createScenarioFactsSource(scenario), config, runDate: '2026-03-03', business: window });
    expect(r.coverage.biz_hours_configured).toBe(true);
    const web = r.teams.find((t) => t.team === 'Web' && t.origin === 'human');
    // Saved filters: ready Tue 24 Feb 09:12 UTC, first reviewed Fri 27 Feb 14:03 UTC (inline comment): 76.85 h on the wall, and less in business hours.
    expect(web?.metrics['pickup_h_wall']).toMatchObject({ n: 1, p50: 76.85 });
    expect(web?.metrics['pickup_h_biz']).toMatchObject({ n: 1 });
    expect((web?.metrics['pickup_h_biz'] as { p50: number }).p50).toBeLessThan((web?.metrics['pickup_h_wall'] as { p50: number }).p50);
  });

  it('lets a team keep its own hours and zone over the settings', async () => {
    const base = { source: createScenarioFactsSource(scenario), runDate: '2026-03-03', business: window };
    const plain = await buildBaseline({ ...base, config });
    const own = await buildBaseline({ ...base, config: { ...config, teams: [{ team: 'Web', repos: ['contoso/web-app'], calendar: { timeZone: 'Asia/Tokyo' } }, config.teams[1] as never] } });
    expect(own.config_sha256).not.toBe(plain.config_sha256);
    const biz = (r: typeof plain) => (r.teams.find((t) => t.team === 'Web' && t.origin === 'human')?.metrics['pickup_h_biz'] as { p50: number }).p50;
    expect(biz(own)).not.toBe(biz(plain));
  });

  it('has no calendar, and says wall-clock only, when business hours are unknown', async () => {
    const r = await buildBaseline({ source: createScenarioFactsSource(scenario), config, runDate: '2026-03-03', business: null });
    expect(r.coverage.biz_hours_configured).toBe(false);
    expect(r.coverage_line).toContain('wall-clock only');
  });
});

describe('npm run baseline', () => {
  it('writes baseline-<date>.json and .csv, prints the coverage line, and sits beside the eval scorecard (schema, kind, coverage line)', async () => {
    const out = join(tmp(), 'results');
    const r = await cli(['--out', out, '--run-date', '2026-03-03']);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/^Coverage: 12 of 14 PRs measured \(86%\) across \d teams? \/ 2 platforms;/);
    expect(readdirSync(out).sort()).toEqual(['baseline-2026-03-03.csv', 'baseline-2026-03-03.json']);
    const json = JSON.parse(readFileSync(join(out, 'baseline-2026-03-03.json'), 'utf8')) as Record<string, unknown>;
    expect(json).toMatchObject({ schema: 'prdash-baseline/1', kind: 'review-baseline', run_date: '2026-03-03', window: { start: '2025-12-03', end: '2026-03-03', days: 90 }, source: 'mock-scenario' });
    expect(Object.keys(json)).toEqual(expect.arrayContaining(['config_sha256', 'tool_version', 'coverage', 'coverage_line', 'teams', 'benchmarks']));
    expect(readFileSync(join(out, 'baseline-2026-03-03.csv'), 'utf8').split('\n')[0]).toBe('run_date,window_start,window_end,config_sha256,platform,team,origin,metric,unit,clock,n,p50,p75,p90,mean,rate,suppressed,benchmark_source,benchmark_band');
  });

  it('holds nothing about people: no login, repo, branch, title or path from the scenario reaches either file', async () => {
    const out = join(tmp(), 'results');
    await cli(['--out', out, '--run-date', '2026-03-03']);
    const text = readFileSync(join(out, 'baseline-2026-03-03.json'), 'utf8') + readFileSync(join(out, 'baseline-2026-03-03.csv'), 'utf8');
    const scenario = readFileSync(new URL('../../mocks/scenarios/default.json', import.meta.url), 'utf8');
    for (const word of ['sofia-alvarez', 'priya-raman', 'tomas-berg', 'jun-takeda', 'mina-okafor', 'autofix-agent', 'web-app', 'billing-api', 'feature/saved-filters', 'Add saved filters', 'QueueView', 'attacker.invalid']) {
      expect(scenario, word).toContain(word);
      expect(text, word).not.toContain(word);
    }
  });

  it('is the same on a second run, and the default run date is the scenario date', async () => {
    const a = await cli(['--json', '--out', join(tmp(), 'a')]);
    const b = await cli(['--json', '--out', join(tmp(), 'b')]);
    expect(a.out).toBe(b.out);
    expect(JSON.parse(a.out).run_date).toBe('2026-03-02');
  });

  it('reads a config file, and suppresses cells below the minimum it sets', async () => {
    const dir = tmp();
    const file = join(dir, 'config.json');
    writeFileSync(file, JSON.stringify({ teams: [{ team: 'All', repos: ['contoso/'] }], minCell: 10 }));
    const r = await cli(['--config', file, '--json', '--out', join(dir, 'o'), '--run-date', '2026-03-03']);
    const json = JSON.parse(r.out) as { teams: { team: string; metrics: Record<string, { suppressed?: boolean }> }[] };
    expect(new Set(json.teams.map((t) => t.team))).toEqual(new Set(['All']));
    expect(json.teams.every((t) => Object.values(t.metrics).every((c) => c.suppressed === true))).toBe(true);
  });

  it('refuses a live source honestly, a bad date, a missing config and an unknown option, and writes nothing', async () => {
    const out = join(tmp(), 'never');
    expect((await cli(['--source', 'live', '--out', out])).err).toMatch(/needs the synced pull request data, which is not built yet/);
    expect((await cli(['--run-date', 'soon', '--out', out])).err).toMatch(/YYYY-MM-DD/);
    expect((await cli(['--config', '/no/such/file.json', '--out', out])).err).toMatch(/Cannot read/);
    expect((await cli(['--wat'])).code).toBe(1);
    expect(existsSync(out)).toBe(false);
  });
});
