import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { TOKEN_PATTERNS } from '@prdash/core';
import { describe, expect, it } from 'vitest';
import { defaultRoots, scanRoots, scanText } from '../check-secrets.js';

// Token-shaped canaries are built at run time so that no file in the repository contains one.
const gh = `ghp_${'a1B2'.repeat(9)}`;
const ant = `sk-ant-${'x9'.repeat(12)}`;
const jwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'c2lnbmF0dXJlc2lnbmF0dXJl'].join('.');
const bearer = `Authorization: Bearer ${'Zz9'.repeat(8)}`;

function tree(files: Record<string, string | Uint8Array>): string {
  const root = mkdtempSync(join(tmpdir(), 'secrets-'));
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
}

describe('scanText @AC-F00-5.2', () => {
  it('finds every token shape core redacts, and says which kind', () => {
    for (const [sample, name] of [[gh, 'GitHub token'], [ant, 'Anthropic API key'], [jwt, 'JWT'], [bearer, 'Authorization header value']] as const) {
      const found = scanText(`line one\nthe value is ${sample} here\n`, 'x.log');
      expect(found, name).toHaveLength(1);
      expect(found[0]?.pattern).toBe(name);
      expect(found[0]?.where).toBe('x.log:2');
    }
  });

  it('never repeats the value it found', () => {
    const [f] = scanText(`token ${gh}`, 'x.log');
    expect(JSON.stringify(f)).not.toContain(gh);
    expect(f?.sample).toMatch(/^ghp_…\(\d+ characters\)$/);
  });

  it('is clean on ordinary text, ids and hashes', () => {
    expect(scanText('{"id":"01HZX","sha":"9fceb02d0ae598e95dc970b74767f19372d61af8","evt":"sync.done"}', 'x.json')).toEqual([]);
  });

  it('uses the patterns that the logger redacts with, so they stay in step @TM-SECRET-SCAN', () => {
    expect(TOKEN_PATTERNS.length).toBeGreaterThanOrEqual(8);
    for (const { name } of TOKEN_PATTERNS) expect(name).toBeTruthy();
  });
});

describe('scanRoots @AC-F00-5.2', () => {
  it('scans logs and export files, and names the file and line @TM-SECRET-SCAN', async () => {
    const root = tree({
      '.review-queue/logs/app.log': `{"evt":"sync"}\n{"evt":"post","data":{"auth":"${gh}"}}\n`,
      '.review-queue/exports/prdash-export.json': `{"settings":{"note":"${ant}"}}`,
      '.review-queue/exports/clean.json': '{"settings":{}}',
    });
    const res = await scanRoots(root, ['.review-queue']);
    expect(res.findings.map((f) => `${f.where} ${f.pattern}`).sort()).toEqual([
      '.review-queue/exports/prdash-export.json:1 Anthropic API key',
      '.review-queue/logs/app.log:2 GitHub token',
    ]);
    expect(res.scanned).toHaveLength(3);
  });

  it('scans every table and column of a SQLite database @TM-SECRET-SCAN', async () => {
    const root = tree({});
    const dir = join(root, '.review-queue');
    mkdirSync(dir);
    const db = new DatabaseSync(join(dir, 'review-queue.db'));
    db.exec('CREATE TABLE credential_ref (id TEXT, path TEXT); CREATE TABLE note (id INTEGER PRIMARY KEY, body TEXT, raw BLOB)');
    db.prepare('INSERT INTO credential_ref VALUES (?, ?)').run('a', '/home/me/.tokens/gh');
    db.prepare('INSERT INTO note (body, raw) VALUES (?, ?)').run('fine', Buffer.from(`prefix ${gh} suffix`));
    db.prepare('INSERT INTO note (body, raw) VALUES (?, ?)').run(`oops ${ant}`, null);
    db.close();
    const res = await scanRoots(root, ['.review-queue']);
    expect(res.findings.map((f) => `${f.where} ${f.pattern}`).sort()).toEqual([
      '.review-queue/review-queue.db: note.body row 2 Anthropic API key',
      '.review-queue/review-queue.db: note.raw row 1 GitHub token',
    ]);
    expect(res.notes).toEqual([]);
  });

  it('says so when there is nothing to scan, rather than passing silently', async () => {
    const res = await scanRoots(tree({}), ['.review-queue', 'fixtures']);
    expect(res.findings).toEqual([]);
    expect(res.notes).toEqual(['no data directory to scan (.review-queue, fixtures): no logs, databases or exports exist yet']);
  });

  it('notes a database it could not open and a binary export it skips, and still scans the rest', async () => {
    const root = tree({ 'data/broken.db': 'not a database', 'data/export.zip': new Uint8Array([80, 75, 3, 4]), 'data/a.log': 'clean' });
    const res = await scanRoots(root, ['data']);
    expect(res.findings).toEqual([]);
    expect(res.notes.join('\n')).toMatch(/data\/broken\.db: could not be read as a SQLite database/);
    expect(res.notes.join('\n')).toMatch(/data\/export\.zip: archive not scanned/);
    expect(res.scanned).toEqual(['data/a.log']);
  });
});

describe('this repository', () => {
  it('has no token-shaped value in its test data, mock scenarios or local data directory', async () => {
    const root = fileURLToPath(new URL('../../', import.meta.url));
    const res = await scanRoots(root, defaultRoots(root));
    expect(res.findings).toEqual([]);
  });
});
