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

  it('the harness build (npm run build:harness) adds /__dev/primitives/', async () => {
    const dir = await buildTo('harness');
    expect(existsSync(join(dir, 'index.html'))).toBe(true);
    expect(existsSync(join(dir, '__dev', 'primitives', 'index.html'))).toBe(true);
  }, 60_000);
});
