import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MIGRATIONS, openStorage } from '../../storage/index.js';
import { buildRelease, type ReleaseResult } from '../release.js';

// `npm run release` (ADR-0020): a versioned tarball with the built web and the server compiled to JavaScript, started
// with plain node. These tests build one for real and run what it built.

const repoRoot = fileURLToPath(new URL('../../../../../', import.meta.url));
const cleanup: string[] = [];
const children: ChildProcess[] = [];
// Inside the repo's own (ignored) dist/, so the release's dependencies resolve from the repo's node_modules, as they would from an install.
const outDir = join(repoRoot, 'dist', `release-test-${process.pid}`);
const fakeWeb = mkdtempSync(join(tmpdir(), 'prdash-web-'));
cleanup.push(fakeWeb, outDir);
let built: ReleaseResult;
const bin = (name: string): string => join(built.stageDir, 'server', 'src', 'bin', name);
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'prdash-rel-'));
  cleanup.push(d);
  return d;
};
const T0 = Date.parse('2026-03-02T10:00:00Z');

beforeAll(async () => {
  writeFileSync(join(fakeWeb, 'index.html'), '<!doctype html><title>PR Review Dash</title><p>release test web shell</p>');
  mkdirSync(join(fakeWeb, 'assets'));
  writeFileSync(join(fakeWeb, 'assets', 'app.js'), 'export {};');
  built = await buildRelease({ repoRoot, webDist: fakeWeb, outDir });
}, 120_000);

afterAll(() => {
  for (const c of children) c.kill('SIGKILL');
  for (const d of cleanup) rmSync(d, { recursive: true, force: true });
});

const serverVersion = (): string => (JSON.parse(readFileSync(join(repoRoot, 'server', 'package.json'), 'utf8')) as { version: string }).version;

describe('what the release holds', () => {
  it('is a versioned tarball of an installable package', () => {
    expect(built.version).toBe(serverVersion());
    expect(built.tarball).toBe(join(outDir, `prdash-${built.version}.tgz`));
    expect(existsSync(built.tarball)).toBe(true);
    expect(statSync(built.tarball).size).toBeGreaterThan(10_000);
    expect(readFileSync(`${built.tarball}.sha256`, 'utf8')).toMatch(new RegExp(`^[0-9a-f]{64}  prdash-${built.version.replaceAll('.', '\\.')}\\.tgz\\n$`));
    const pkg = JSON.parse(readFileSync(join(built.stageDir, 'package.json'), 'utf8')) as Record<string, unknown>;
    expect(pkg).toMatchObject({ name: 'prdash', version: built.version, type: 'module', bin: { prdash: 'server/src/bin/prdash.js' }, engines: { node: '>=22' }, license: 'MIT' });
    expect(pkg['private']).toBeUndefined();
    expect(pkg['scripts']).toBeUndefined();
  });

  it('packs the built web, the compiled server, the PM2 file and the licence, and no source, tests or node_modules', () => {
    const files = built.files;
    expect(files).toEqual(expect.arrayContaining(['package.json', 'LICENSE', 'sections.json', 'packs/builtin.json', 'packs/sample-pack.json', 'ecosystem.config.cjs', 'web/dist/index.html', 'web/dist/assets/app.js', 'server/src/bin/prdash.js', 'server/src/bin/service.js', 'server/src/bin/worker.js']));
    expect(files.filter((f) => /\.tsx?$/.test(f) || f.includes('node_modules') || f.includes('/test/'))).toEqual([]);
  });

  it('depends on the packages the bundles import (and only those), at the versions the repo declares, with none of the repo workspaces', () => {
    const pkg = JSON.parse(readFileSync(join(built.stageDir, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
    expect(Object.keys(pkg.dependencies)).toEqual(expect.arrayContaining(['better-sqlite3', 'fastify', 'pm2', 'pino', 'pino-roll', '@sinclair/typebox']));
    expect(Object.keys(pkg.dependencies).filter((d) => d.startsWith('@prdash/'))).toEqual([]);
    expect(Object.keys(pkg.dependencies)).not.toContain('tsx');
    expect(Object.keys(pkg.dependencies)).not.toContain('esbuild');
    expect(pkg.dependencies['pm2']).toBe('7.1.4');
  });

  it('is plain JavaScript: no TypeScript imports, no tsx, and the PM2 apps point at the compiled files', () => {
    for (const name of ['prdash.js', 'service.js', 'worker.js']) {
      const text = readFileSync(bin(name), 'utf8');
      expect(text, name).not.toMatch(/from\s+["'][^"']*\.tsx?["']/);
      expect(text, name).not.toMatch(/import\(["'][^"']*\.tsx?["']\)/);
    }
    expect(readFileSync(bin('prdash.js'), 'utf8').startsWith('#!/usr/bin/env node\n')).toBe(true);
    const eco = createRequire(join(built.stageDir, 'x.cjs'))(join(built.stageDir, 'ecosystem.config.cjs')) as { apps: { name: string; script: string; node_args?: string[]; stop_exit_codes: number[] }[] };
    expect(eco.apps.map((a) => a.name)).toEqual(['prdash-service', 'prdash-worker']);
    for (const app of eco.apps) {
      expect(app.script).toMatch(/\.js$/);
      expect(existsSync(join(built.stageDir, app.script)), app.script).toBe(true);
      expect(app.node_args ?? []).not.toContain('tsx');
      expect(app.stop_exit_codes).toEqual(expect.arrayContaining([75, 78]));
    }
  });

  it('holds the sample pack but none of the mock platforms, their scenarios or their fake tokens (ADR-0024)', () => {
    for (const name of ['prdash.js', 'service.js', 'worker.js']) {
      const text = readFileSync(bin(name), 'utf8');
      expect(text, name).not.toMatch(/mock-github|mock-ado|createMockGithub|createMockAdo|mock-token-|mock-ado-pat-|127\.0\.0\.1:\d{4}\/__mock/);
    }
    const pack = readFileSync(join(built.stageDir, 'packs', 'sample-pack.json'), 'utf8');
    expect(pack).not.toMatch(/127\.0\.0\.1|mock-token|mock-ado-pat|owner-1/);
  });

  it('a checkout still runs through tsx', () => {
    const eco = createRequire(import.meta.url)(join(repoRoot, 'ecosystem.config.cjs')) as { apps: { script: string; node_args?: string[] }[] };
    for (const app of eco.apps) {
      expect(app.script).toMatch(/\.ts$/);
      expect(app.node_args).toEqual(['--import', 'tsx']);
    }
  });

  it('refuses to build without a built web, and when the two package versions disagree', async () => {
    await expect(buildRelease({ repoRoot, webDist: join(tmp(), 'nope'), outDir: tmp() })).rejects.toThrow(/npm run build/);
    const root = tmp();
    mkdirSync(join(root, 'server'));
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'prdash', version: '1.0.0' }));
    writeFileSync(join(root, 'server', 'package.json'), JSON.stringify({ name: '@prdash/server', version: '1.0.1' }));
    await expect(buildRelease({ repoRoot: root, webDist: fakeWeb, outDir: tmp() })).rejects.toThrow(/1\.0\.0.*1\.0\.1/s);
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'prdash', version: 'v1' }));
    writeFileSync(join(root, 'server', 'package.json'), JSON.stringify({ name: '@prdash/server', version: 'v1' }));
    await expect(buildRelease({ repoRoot: root, webDist: fakeWeb, outDir: tmp() })).rejects.toThrow(/semver/i);
  });
});

describe('what the release runs, with plain node and no tsx', () => {
  const run = (file: string, args: string[], dataDir: string): ReturnType<typeof spawnSync> =>
    spawnSync(process.execPath, [file, ...args], { env: { ...process.env, PRDASH_HOME: dataDir }, encoding: 'utf8', timeout: 30_000 });

  it('the launcher says its version and the state of the database', () => {
    const r = run(bin('prdash.js'), ['version'], tmp());
    expect(r.status).toBe(0);
    expect(String(r.stdout)).toContain(`prdash ${built.version}`);
    expect(String(r.stdout)).toMatch(/no database yet/);
    expect(String(run(bin('prdash.js'), ['--version'], tmp()).stdout)).toContain(`prdash ${built.version}`);
  });

  it('the launcher reads the database through the bundled storage section (the native module resolves)', async () => {
    const dir = tmp();
    const { db } = await openStorage({ dataDir: dir, migrations: MIGRATIONS, appVersion: '0.0.1', now: () => T0 });
    db.close();
    const r = run(bin('prdash.js'), ['status'], dir);
    expect(r.status).toBe(0);
    expect(String(r.stdout)).toMatch(new RegExp(`database schema ${MIGRATIONS.length} \\(current\\)`));
    expect(String(r.stdout)).toMatch(/service {2}stopped/);
  });

  it('the service serves the packaged web behind the launch token and reports its version', async () => {
    const dir = tmp();
    const child = spawn(process.execPath, [bin('service.js')], { env: { ...process.env, PRDASH_HOME: dir, PRDASH_PORT: '0' }, stdio: 'ignore' });
    children.push(child);
    const infoPath = join(dir, 'run', 'service.json');
    for (let i = 0; i < 100 && !existsSync(infoPath); i++) await new Promise((r) => setTimeout(r, 100));
    const info = JSON.parse(readFileSync(infoPath, 'utf8')) as { url: string; version: string };
    expect(info.version).toBe(built.version);
    const token = readFileSync(join(dir, 'run', 'token'), 'utf8');
    const page = await fetch(`${info.url}?token=${token}`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('release test web shell');
    expect((await fetch(info.url)).status).toBe(401);
    const exited = new Promise<number | null>((resolve) => child.once('exit', (code) => resolve(code)));
    child.kill('SIGTERM');
    // Windows has no SIGTERM: the process is ended outright and has no exit code (ADR-0020: best effort there).
    expect(await exited).toBe(process.platform === 'win32' ? null : 0);
  }, 30_000);

  it('the worker and the service refuse a database newer than the release, exit 78 (which PM2 does not restart), and change nothing', async () => {
    const dir = tmp();
    const future = [...MIGRATIONS, { version: MIGRATIONS.length + 1, section: 'fixture', up: 'CREATE TABLE from_the_future (id INTEGER PRIMARY KEY);' }];
    const { db } = await openStorage({ dataDir: dir, migrations: future, appVersion: '9.9.9', now: () => T0 });
    db.close();
    const before = readFileSync(join(dir, 'review-queue.db'));
    for (const name of ['worker.js', 'service.js']) {
      const r = run(bin(name), [], dir);
      expect(r.status, name).toBe(78);
    }
    expect(readFileSync(join(dir, 'review-queue.db')).equals(before)).toBe(true);
    const logged = readdirSync(join(dir, 'logs')).map((f) => readFileSync(join(dir, 'logs', f), 'utf8')).join('\n');
    expect(logged).toContain('database-version');
    expect(logged).toContain('9.9.9');
    expect(String(run(bin('prdash.js'), ['version'], dir).stdout)).toMatch(/newer than this build/);
  });
});
