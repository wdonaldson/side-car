/// <reference types="node" />
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { afterAll, describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const out: string[] = [];
afterAll(() => {
  for (const dir of out) rmSync(dir, { recursive: true, force: true });
});

async function buildTo(mode: string): Promise<string> {
  const outDir = mkdtempSync(join(tmpdir(), `prdash-web-${mode}-`));
  out.push(outDir);
  await build({ root, mode, logLevel: 'silent', build: { outDir, emptyOutDir: true } });
  return outDir;
}

const listAll = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? listAll(join(dir, e.name)).map((f) => `${e.name}/${f}`) : [e.name]));

// The dev harness (/__dev/primitives/) is for the e2e run and dev:mock only; a release build must not carry it.
describe('web build output', () => {
  it('a plain build (npm run build) has no __dev entry and no harness code', async () => {
    const dir = await buildTo('production');
    expect(existsSync(join(dir, 'index.html'))).toBe(true);
    expect(existsSync(join(dir, '__dev'))).toBe(false);
    const files = listAll(dir);
    expect(files.filter((f) => f.includes('__dev') || f.includes('primitives'))).toEqual([]);
    for (const f of files.filter((n) => n.endsWith('.js'))) {
      expect(readFileSync(join(dir, f), 'utf8')).not.toContain('Layout primitives (dev)');
    }
  }, 60_000);

  // F18 T033: `web/src/shell/sample/` (the mock queue, its fictional PRs and its styles) is the primitives' fixture. None of it
  // may reach a release build, in the script or the styles; each marker below is a string only the fixture or its harness holds.
  it('a plain build carries none of the sample fixture: not its queue, its fictional PRs, its styles or its harness hooks', async () => {
    const dir = await buildTo('production');
    const markers = ['Add retry with backoff to the billing client', 'Fix export timeout for large Acme tenants', 'Needs me', 'sample-sheet-option', 'sample-bar-title', 'gallery-row', 'confirm-result'];
    for (const f of listAll(dir).filter((n) => n.endsWith('.js') || n.endsWith('.css') || n.endsWith('.html'))) {
      const text = readFileSync(join(dir, f), 'utf8');
      for (const marker of markers) expect(text.includes(marker), `${f} contains "${marker}"`).toBe(false);
    }
  }, 60_000);

  it('the harness build (npm run build:harness) adds /__dev/primitives/', async () => {
    const dir = await buildTo('harness');
    expect(existsSync(join(dir, 'index.html'))).toBe(true);
    expect(existsSync(join(dir, '__dev', 'primitives', 'index.html'))).toBe(true);
  }, 60_000);
});
