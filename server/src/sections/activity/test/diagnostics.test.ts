import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import type { ActivityEntry, Ulid } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { DiagnosticsSecretError, assertNoSecrets, buildDiagnosticsBundle, createPseudonymizer, tar, type DiagnosticsInput } from '../diagnostics.js';

// AC-F13-4.3: a diagnostics bundle holds logs and Activity for a period, with secrets removed and names pseudonymized by
// default, and a scan proves no secret is present. AC-F00-8.4: nothing secret in logs. Tokens are built at run time.
const root = fileURLToPath(new URL('../../../../../', import.meta.url));
const gh = `ghp_${'a1B2'.repeat(9)}`;
const ant = `sk-ant-${'x9'.repeat(12)}`;
const jwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'c2lnbmF0dXJlc2lnbmF0dXJl'].join('.');
const home = '/home/pat';

const entry = (over: Partial<ActivityEntry> = {}): ActivityEntry => ({
  id: 'A1' as Ulid, owner: { id: 'me' as Ulid, kind: 'local' }, at: 1, summary: 'Synced acme-corp/ledger-service', data: { kind: 'system', event: 'upgraded', detail: `ok ${gh}` }, correlation: {}, ...over,
});

function input(over: Partial<DiagnosticsInput> = {}): DiagnosticsInput {
  return {
    outDir: mkdtempSync(join(tmpdir(), 'diag-')),
    now: Date.UTC(2026, 11, 16, 12),
    period: { from: Date.UTC(2026, 11, 9), to: Date.UTC(2026, 11, 16) },
    logs: [
      `{"evt":"sync.done","repo":"acme-corp/ledger-service","path":"${home}/.prdash/db","authorization":"Bearer ${'Zz9'.repeat(8)}"}`,
      `{"evt":"post","note":"used ${gh} and ${ant}"}`,
      `{"evt":"auth","jwt":"${jwt}"}`,
    ],
    activity: [entry(), entry({ id: 'A2' as Ulid, why: `${gh}` })],
    versions: { app: '0.0.0', node: '24.0.0', api: 'v1', migration: 3 },
    settings: [
      { key: 'sync.interval', value: 60, scope: 'global' },
      { key: 'sources.gh.credentialRef', value: 'env:GITHUB_TOKEN', secretRef: true },
      { key: 'sources.gh.token', value: 'literal-secret-value' },
      { key: 'ui.note', value: `see ${gh}` },
    ],
    manifest: JSON.stringify({ sections: [{ id: 'activity' }] }),
    homeDir: home,
    names: { orgs: ['acme-corp'], repos: ['ledger-service'], users: ['pat'] },
    ...over,
  };
}

const readAll = (dir: string): Record<string, string> => {
  const out: Record<string, string> = {};
  const walk = (d: string): void => {
    for (const name of readdirSync(d)) {
      const path = join(d, name);
      if (statSync(path).isDirectory()) walk(path);
      else out[path.slice(dir.length + 1).split(sep).join('/')] = readFileSync(path, 'utf8');
    }
  };
  walk(dir);
  return out;
};

describe('the diagnostics bundle @AC-F00-8.5', () => {
  it('holds logs, the Activity tail, versions, settings and the sections manifest, in a folder and a tar.gz', () => {
    const res = buildDiagnosticsBundle(input());
    expect(res.files.sort()).toEqual(['activity.json', 'bundle.json', 'logs/app.log', 'sections.json', 'settings.json', 'versions.json']);
    const files = readAll(res.dir);
    expect(Object.keys(files).sort()).toEqual(res.files.sort());
    expect(JSON.parse(files['versions.json'] ?? '')).toEqual({ app: '0.0.0', node: '24.0.0', api: 'v1', migration: 3 });
    expect(JSON.parse(files['activity.json'] ?? '')).toHaveLength(2);
    expect(JSON.parse(files['bundle.json'] ?? '')).toMatchObject({ pseudonymized: true, period: { from: '2026-12-09T00:00:00.000Z' } });
    expect(res.dir).toMatch(/prdash-diagnostics-2026-12-16T12-00-00-000Z$/);
    expect(existsSync(res.archive)).toBe(true);
  });

  it('removes every secret: tokens in logs and Activity, and values under secret-shaped settings keys', () => {
    const res = buildDiagnosticsBundle(input());
    const everything = Object.values(readAll(res.dir)).join('\n') + gunzipSync(readFileSync(res.archive)).toString('latin1');
    for (const secret of [gh, ant, jwt, 'Zz9Zz9', 'literal-secret-value']) expect(everything).not.toContain(secret);
    const settings = JSON.parse(readAll(res.dir)['settings.json'] ?? '') as { key: string; value: unknown }[];
    expect(settings.find((s) => s.key === 'sources.gh.credentialRef')?.value).toBe('env:GITHUB_TOKEN'); // a reference is kept
    expect(settings.find((s) => s.key === 'sources.gh.token')?.value).toBe('[secret]');
    expect(settings.find((s) => s.key === 'sync.interval')?.value).toBe(60);
  });

  it('shows the home folder as ~ and pseudonymizes org, repo and user names by default', () => {
    const files = readAll(buildDiagnosticsBundle(input()).dir);
    const log = files['logs/app.log'] ?? '';
    expect(log).toContain('~/.prdash/db');
    expect(log).toContain('org-1/repo-1');
    expect(log).not.toContain(home);
    expect(files['activity.json']).toContain('Synced org-1/repo-1');
    expect(Object.values(files).join('')).not.toMatch(/acme-corp|\bpat\b/);
  });

  it('keeps the names when the user opts in, and still removes secrets', () => {
    const res = buildDiagnosticsBundle(input({ pseudonymize: false }));
    const files = readAll(res.dir);
    expect(files['logs/app.log']).toContain('acme-corp/ledger-service');
    expect(files['bundle.json']).toContain('"pseudonymized": false');
    expect(Object.values(files).join('')).not.toContain(gh);
  });

  it('is found clean by check:secrets, the same scan CI runs @TM-SECRET-SCAN', () => {
    const res = buildDiagnosticsBundle(input());
    const out = execFileSync(process.execPath, ['--import', 'tsx', join(root, 'scripts/check-secrets.ts'), res.dir], { cwd: root, encoding: 'utf8' });
    expect(out).toMatch(/check:secrets: 6 files scanned, no token-shaped values/);
  });

  it('aborts before writing anything when a token-shaped value is left, naming the file and kind, never the value @TM-SECRET-SCAN', () => {
    expect(() => assertNoSecrets({ 'logs/app.log': 'fine', 'settings.json': `x ${gh}` })).toThrow(DiagnosticsSecretError);
    try {
      assertNoSecrets({ 'settings.json': `x ${gh}` });
    } catch (e) {
      expect((e as Error).message).toBe('diagnostics bundle aborted: token-shaped value in settings.json (GitHub token). Nothing was written.');
      expect((e as Error).message).not.toContain(gh);
    }
    // The manifest is not redacted by the pipeline, so the final scan is what protects against a token in it.
    const i = input({ manifest: { note: gh } });
    expect(() => buildDiagnosticsBundle(i)).toThrow(DiagnosticsSecretError);
    expect(readdirSync(i.outDir)).toEqual([]);
  });
});

describe('names that are also keys @AC-F00-8.5', () => {
  // A repo called `settings` and an org called `summary` are also property names in the bundle's own files.
  const named = (over: Partial<DiagnosticsInput> = {}): DiagnosticsInput =>
    input({
      names: { orgs: ['summary'], repos: ['settings', 'evt'], users: ['pat'] },
      logs: ['{"evt":"sync.done","repo":"summary/settings","user":"pat"}', 'plain text about the settings repo of pat'],
      activity: [entry({ summary: 'Synced summary/settings', subject: 'gh:github.com/summary/settings#1' })],
      ...over,
    });

  it('replaces string values only, so every file stays valid JSON with its keys @AC-F00-8.5', () => {
    const files = readAll(buildDiagnosticsBundle(named()).dir);
    const activity = JSON.parse(files['activity.json'] ?? '') as { summary: string; subject: string; data: unknown }[];
    expect(Object.keys(activity[0] ?? {})).toEqual(expect.arrayContaining(['id', 'owner', 'at', 'summary', 'subject', 'data', 'correlation']));
    expect(activity[0]?.summary).toBe('Synced org-1/repo-1');
    expect(activity[0]?.subject).toBe('gh:github.com/org-1/repo-1#1');
    const settings = JSON.parse(files['settings.json'] ?? '') as Record<string, unknown>[];
    expect(Object.keys(settings[0] ?? {})).toEqual(['key', 'scope', 'secretRef', 'value']);
    expect(JSON.parse(files['versions.json'] ?? '')).toHaveProperty('app');
  });

  it('keeps log keys when a log line is JSON, and replaces text in a plain line', () => {
    const lines = (readAll(buildDiagnosticsBundle(named()).dir)['logs/app.log'] ?? '').trimEnd().split('\n');
    expect(JSON.parse(lines[0] ?? '')).toEqual({ evt: 'sync.done', repo: 'org-1/repo-1', user: 'user-1' });
    expect(lines[1]).toBe('plain text about the repo-1 repo of user-1');
  });

  it('still hides the name wherever it is a value, in every file', () => {
    const files = readAll(buildDiagnosticsBundle(named()).dir);
    expect(files['activity.json']).not.toMatch(/\/settings#/);
    expect(files['logs/app.log']).not.toContain('"summary/settings"');
  });
});

describe('pseudonymizer and tar', () => {
  it('replaces whole names only, longest first, and counts them', () => {
    const p = createPseudonymizer({ orgs: ['acme'], repos: ['acme-api', 'api'] }, undefined);
    expect(p.apply('acme/acme-api uses api and rapid-api')).toBe('org-1/repo-1 uses repo-2 and rapid-api');
    expect(p.count).toBe(3);
  });

  it('writes a readable ustar archive', () => {
    const buf = tar({ 'd/a.txt': 'hello', 'd/b.json': '{}' }, 0);
    expect(buf.length % 512).toBe(0);
    expect(buf.subarray(0, 8).toString('ascii').replace(/\0/g, '')).toBe('d/a.txt');
    expect(buf.subarray(257, 262).toString('ascii')).toBe('ustar');
    expect(parseInt(buf.subarray(124, 135).toString('ascii'), 8)).toBe(5);
    expect(buf.subarray(512, 517).toString()).toBe('hello');
    const header = Buffer.from(buf.subarray(0, 512));
    const stored = parseInt(header.subarray(148, 154).toString('ascii'), 8);
    header.fill(0x20, 148, 156);
    expect(header.reduce((a, b) => a + b, 0)).toBe(stored);
  });
});
