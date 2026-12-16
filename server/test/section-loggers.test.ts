import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isNamespace } from '@prdash/core';
import { describe, expect, it } from 'vitest';

// AC-F00-8.4 (T057): every section logs through the logger from packages/core, so entries are structured, carry the
// section namespace and the correlation id, and have secrets redacted (packages/core/test/logger.test.ts proves the
// logger; this proves the sections use it, and only it).

const root = fileURLToPath(new URL('../../', import.meta.url));
const manifest = JSON.parse(readFileSync(`${root}sections.json`, 'utf8')) as { sections: { id: string; namespace: string }[] };
const namespaces = new Set(manifest.sections.map((s) => s.namespace));

const SKIP = new Set(['node_modules', 'dist', 'test', 'tests', '.git', 'coverage', 'storybook-static']);
const isTest = (file: string): boolean => /\.(test|spec|stories)\.tsx?$/.test(file);

function* sources(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* sources(path);
    else if (/\.tsx?$/.test(name) && !isTest(name)) yield path;
  }
}

const rel = (p: string): string => p.slice(root.length).split('\\').join('/');
const code = [
  ...sources(`${root}server/src`),
  ...sources(`${root}web/src`),
  ...sources(`${root}packages/core/src`),
  ...sources(`${root}packages/contracts/src`),
  ...sources(`${root}mocks/github/src`),
  ...sources(`${root}mocks/ado/src`),
  ...sources(`${root}mocks/engine/src`),
].map((file) => ({ file: rel(file), text: readFileSync(file, 'utf8') }));

describe('every section logs through the shared logger @AC-F00-8.4', () => {
  const named = code.flatMap(({ file, text }) => [...text.matchAll(/\.log\(\s*(['"`])(prdash:[^'"`]*)\1/g)].map((m) => ({ file, ns: m[2] ?? '' })));

  it('finds the namespaces the code logs under', () => {
    expect(named.length).toBeGreaterThan(3);
  });

  it('uses only valid prdash:<section>:<component> namespaces whose section is in sections.json (or a mock harness)', () => {
    for (const { file, ns } of named) {
      expect(isNamespace(ns), `${file}: ${ns} is not prdash:<section>:<component>`).toBe(true);
      const section = ns.split(':').slice(0, 2).join(':');
      const mock = file.startsWith('mocks/') && section === 'prdash:mocks';
      expect(namespaces.has(section) || mock, `${file}: ${ns} names no section in sections.json`).toBe(true);
    }
  });

  it("logs under its own section's namespace inside a section's folder", () => {
    for (const { file, ns } of named) {
      const own = /^server\/src\/sections\/([^/]+)\//.exec(file)?.[1];
      if (own === undefined) continue;
      expect(ns.startsWith(`prdash:${own}:`), `${file} logs as ${ns}; a section logs as prdash:${own}:<component>`).toBe(true);
    }
  });

  it('imports the logging library only inside packages/core, and builds a factory only in a composition root', () => {
    const factoryAllowed = [/^packages\/core\//, /^server\/src\/sections\/service\/logging\.ts$/, /^server\/src\/bin\//, /^mocks\/(github|ado)\/src\/server\.ts$/];
    for (const { file, text } of code) {
      if (!file.startsWith('packages/core/')) expect(/from ['"]pino['"]/.test(text), `${file} imports pino; use the logger from packages/core`).toBe(false);
      if (/\bcreateLoggerFactory\(/.test(text)) expect(factoryAllowed.some((r) => r.test(file)), `${file} builds a logger factory; a section receives one`).toBe(true);
    }
  });
});
