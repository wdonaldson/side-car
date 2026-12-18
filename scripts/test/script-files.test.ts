import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { genSteps, pick } from '../run-gen.js';
import { checkSteps, scriptNames } from '../lib/script-files.js';

// F00 T104 (ADR-0025): a generator or a check is a file in scripts/generators or scripts/checks; adding one edits no shared file.

const repo = fileURLToPath(new URL('../../', import.meta.url));

function tree(): string {
  const root = `${mkdtempSync(join(tmpdir(), 'script-files-'))}/`;
  mkdirSync(`${root}scripts/generators`, { recursive: true });
  mkdirSync(`${root}scripts/checks`, { recursive: true });
  for (const f of ['scripts/generators/zeta.ts', 'scripts/generators/alpha.ts', 'scripts/generators/alpha.test.ts', 'scripts/generators/notes.md', 'scripts/checks/links.ts']) writeFileSync(`${root}${f}`, '');
  return root;
}

describe('generators and checks as files', () => {
  it('finds the scripts of a folder in name order, and not tests or other files', () => {
    expect(scriptNames(tree(), 'scripts/generators')).toEqual(['alpha', 'zeta']);
    expect(scriptNames('/no/such/place/', 'scripts/checks')).toEqual([]);
  });

  it('runs the check scripts, the check files and every generator with --check', () => {
    const root = tree();
    const steps = checkSteps(['check:a'], root);
    expect(steps.map((s) => s.label)).toEqual(['check:a', 'checks/links', 'generators/alpha --check', 'generators/zeta --check']);
    expect(steps[2]?.args).toEqual(['tsx', 'scripts/generators/alpha.ts', '--check']);
  });

  it('runs the generator files, then the gen:* scripts that have not moved, and picks by name', () => {
    const root = tree();
    const steps = genSteps({ 'gen:facts': 'x', 'check:facts': 'y', build: 'z' }, root);
    expect(steps.map((s) => s.name)).toEqual(['alpha', 'zeta', 'facts']);
    expect(pick(steps, ['zeta', 'nope'])).toMatchObject({ unknown: ['nope'] });
    expect(pick(steps, []).steps).toHaveLength(3);
  });

  it('has the repository generators as files, each one handling --check', async () => {
    const names = scriptNames(repo, 'scripts/generators');
    expect(names).toEqual(expect.arrayContaining(['compose', 'contributing', 'registration', 'sections', 'mock-routes', 'web-compose', 'shell-ext', 'worker-compose']));
    const { readFileSync } = await import('node:fs');
    for (const n of names) expect(readFileSync(`${repo}scripts/generators/${n}.ts`, 'utf8'), `${n} must handle --check`).toContain("'--check'");
  });
});
