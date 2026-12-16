import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { Principal, SettingsRegistry } from '@prdash/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { createRegistrations } from '../src/registrations.js';
import { createActivity } from '../src/sections/activity/index.js';
import { GLOBAL, createKeyScopeTree, createSettings } from '../src/sections/settings/index.js';
import { MIGRATIONS, createSqliteActivityStore, createSqliteSettingsStore, createUlids, openStorage, readPrincipalId } from '../src/sections/storage/index.js';
import { namesFromScopes, writeDiagnostics } from '../src/diag.js';

// `prdash diag` (ADR-0020, AC-F13-4.3): gathers what the support bundle needs from this machine's data folder and hands it to
// buildDiagnosticsBundle, which redacts, pseudonymizes and scans before it writes. Nothing is uploaded.

const NOW = Date.UTC(2026, 11, 16, 12);
const HOUR = 3_600_000;
// Built at run time, so no token-shaped value sits in the source.
const gh = `ghp_${'a1B2'.repeat(9)}`;
const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'prdash-diag-'));
  dirs.push(d);
  return d;
};

async function dataFolder(): Promise<{ dataDir: string; home: string; settingKeys: SettingsRegistry; principal: Principal }> {
  const home = tmp();
  const dataDir = join(home, '.review-queue');
  const { db } = await openStorage({ dataDir, migrations: MIGRATIONS, appVersion: '0.4.0', now: () => NOW - 2 * HOUR });
  const principal: Principal = { id: readPrincipalId(db), kind: 'local' };
  const { settingKeys } = await createRegistrations({});
  const clock = { now: () => NOW - HOUR, localDay: () => '2026-12-16' };
  const ids = { ulid: createUlids({ now: () => NOW - HOUR }) };
  const settings = createSettings({ registry: settingKeys, store: createSqliteSettingsStore(db), tree: createKeyScopeTree(), clock, ids });
  await settings.set('service.logsKeepDays', GLOBAL, 3, principal);
  const activity = createActivity({ store: createSqliteActivityStore(db), clock, ids });
  await activity.recorder.record(principal, { kind: 'system', event: 'upgraded', detail: `Upgraded; token ${gh} was in a message` }, 'gh:github.com/acme-corp/ledger-service#7');
  db.close();
  mkdirSync(join(dataDir, 'logs'), { recursive: true });
  writeFileSync(
    join(dataDir, 'logs', 'prdash-worker.2026-12-16.1.log'),
    [
      JSON.stringify({ level: 30, time: NOW - 30 * 24 * HOUR, ns: 'prdash:service:worker', evt: 'worker.started', note: 'too old to include' }),
      JSON.stringify({ level: 30, time: NOW - HOUR, ns: 'prdash:service:worker', evt: 'worker.started', repo: 'acme-corp/ledger-service', path: `${home}/.review-queue/review-queue.db` }),
      JSON.stringify({ level: 40, time: NOW - HOUR / 2, ns: 'prdash:service:worker', evt: 'oops', detail: `Authorization: Bearer ${gh}` }),
      'not json at all, home is ' + home,
    ].join('\n') + '\n',
  );
  return { dataDir, home, settingKeys, principal };
}

const read = (path: string): string => readFileSync(path, 'utf8');

describe('prdash diag', () => {
  it('writes a bundle with logs, Activity, versions, settings and sections, and says where', async () => {
    const f = await dataFolder();
    const repoRoot = tmp();
    writeFileSync(join(repoRoot, 'sections.json'), JSON.stringify({ version: 1, sections: [{ id: 'storage' }] }));
    const out = tmp();
    const res = await writeDiagnostics({ dataDir: f.dataDir, repoRoot, outDir: out, now: NOW, homeDir: f.home, settingKeys: f.settingKeys, appVersion: '0.5.0', node: '24.0.0', platform: 'linux', arch: 'x64' });
    expect(res.archive.startsWith(out)).toBe(true);
    expect(existsSync(res.archive)).toBe(true);
    expect(res.files.sort()).toEqual(['activity.json', 'bundle.json', 'logs/app.log', 'sections.json', 'settings.json', 'versions.json']);

    const versions = JSON.parse(read(join(res.dir, 'versions.json'))) as Record<string, unknown>;
    expect(versions).toMatchObject({ app: '0.5.0', node: '24.0.0', platform: 'linux', arch: 'x64', database: { schema: MIGRATIONS.length, knownSchema: MIGRATIONS.length, lastOpenedBy: '0.4.0' } });
    expect(JSON.parse(read(join(res.dir, 'sections.json')))).toMatchObject({ sections: [{ id: 'storage' }] });
    const settings = JSON.parse(read(join(res.dir, 'settings.json'))) as { key: string; value: unknown; secretRef: boolean }[];
    expect(settings).toEqual([expect.objectContaining({ key: 'service.logsKeepDays', value: 3, secretRef: false })]);
    expect(JSON.parse(read(join(res.dir, 'activity.json')))).toHaveLength(1);
    expect(existsSync(join(res.dir, '..'))).toBe(true);
    // The archive is the same bytes the folder holds.
    expect(gunzipSync(readFileSync(res.archive)).toString('latin1')).toContain('worker.started');
  });

  it('keeps only the log lines inside the period, and none of the secrets, home folders or names', async () => {
    const f = await dataFolder();
    const res = await writeDiagnostics({ dataDir: f.dataDir, repoRoot: tmp(), outDir: tmp(), now: NOW, homeDir: f.home, settingKeys: f.settingKeys, appVersion: '0.5.0' });
    const log = read(join(res.dir, 'logs', 'app.log'));
    expect(log).toContain('worker.started');
    expect(log).not.toContain('too old to include');
    let everything = '';
    for (const file of res.files) everything += read(join(res.dir, file));
    expect(everything).not.toContain(gh);
    expect(everything).not.toContain(f.home);
    expect(everything).toContain('~/.review-queue');
    expect(everything).not.toContain('acme-corp');
    expect(everything).not.toContain('ledger-service');
    expect(everything).toMatch(/org-1/);
    expect(res.pseudonyms).toBeGreaterThan(0);
  });

  it('keeps the names only when the person opts in, and still removes the secrets', async () => {
    const f = await dataFolder();
    const res = await writeDiagnostics({ dataDir: f.dataDir, repoRoot: tmp(), outDir: tmp(), now: NOW, homeDir: f.home, settingKeys: f.settingKeys, appVersion: '0.5.0', includeNames: true });
    expect(JSON.parse(read(join(res.dir, 'bundle.json')))).toMatchObject({ pseudonymized: false });
    const text = read(join(res.dir, 'logs', 'app.log')) + read(join(res.dir, 'activity.json'));
    expect(text).toContain('acme-corp/ledger-service');
    expect(text).not.toContain(gh);
  });

  it('works with no database yet, and with a period of the person\'s choosing', async () => {
    const home = tmp();
    const dataDir = join(home, '.review-queue');
    const { settingKeys } = await createRegistrations({});
    const res = await writeDiagnostics({ dataDir, repoRoot: tmp(), outDir: tmp(), now: NOW, homeDir: home, settingKeys, appVersion: '0.5.0', hours: 1 });
    expect(JSON.parse(read(join(res.dir, 'activity.json')))).toEqual([]);
    expect(JSON.parse(read(join(res.dir, 'versions.json')))).toMatchObject({ database: { exists: false } });
    expect(JSON.parse(read(join(res.dir, 'bundle.json')))).toMatchObject({ period: { from: new Date(NOW - HOUR).toISOString() } });
  });

  it('says in the bundle when the sections manifest is not there (an installed release)', async () => {
    const f = await dataFolder();
    const res = await writeDiagnostics({ dataDir: f.dataDir, repoRoot: join(tmp(), 'nowhere'), outDir: tmp(), now: NOW, homeDir: f.home, settingKeys: f.settingKeys, appVersion: '0.5.0' });
    expect(JSON.parse(read(join(res.dir, 'sections.json')))).toEqual({ available: false });
  });

  it('writes to <data folder>/diagnostics by default, and reads nothing it is not meant to: the token file is not in the bundle', async () => {
    const f = await dataFolder();
    mkdirSync(join(f.dataDir, 'run'), { recursive: true });
    const secret = 'launch-token-0123456789abcdefghij';
    writeFileSync(join(f.dataDir, 'run', 'token'), secret);
    const res = await writeDiagnostics({ dataDir: f.dataDir, repoRoot: tmp(), now: NOW, homeDir: f.home, settingKeys: f.settingKeys, appVersion: '0.5.0' });
    expect(res.dir.startsWith(join(f.dataDir, 'diagnostics'))).toBe(true);
    for (const file of res.files) expect(read(join(res.dir, file))).not.toContain(secret);
    expect(readdirSync(join(f.dataDir, 'diagnostics')).length).toBe(2);
  });
});

describe('names to pseudonymize', () => {
  it('are read from the scope keys and Activity subjects: organisations, projects and repositories', () => {
    expect(
      namesFromScopes(['gh:github.com/acme-corp/ledger-service', 'ado:dev.azure.com/contoso/payments/api', 'gh:github.com/acme-corp/billing#12', 'global', 'sources', 'gh:github.com']),
    ).toEqual({ orgs: ['acme-corp', 'contoso'], repos: ['ledger-service', 'payments', 'api', 'billing'] });
  });
});
