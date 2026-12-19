import { describe, expect, it } from 'vitest';
import { discoveredChecks, expandScript } from '../lib/npm-scripts.js';
import { runChecks } from '../run-checks.js';

describe('expandScript', () => {
  const scripts = { ci: 'npm run ci:core && npm run test:stories', 'ci:core': 'npm run lint && npm run check:x', lint: 'eslint .', loop: 'npm run loop' };

  it('includes the text of every script it calls, however deep', () => {
    const text = expandScript(scripts, 'ci');
    expect(text).toContain('npm run check:x');
    expect(text).toContain('eslint .');
    expect(text).toContain('npm run test:stories');
  });

  it('is empty for an unknown script and stops at a cycle', () => {
    expect(expandScript(scripts, 'nope')).toBe('');
    expect(expandScript(scripts, 'loop')).toBe('npm run loop ');
  });
});

describe('discoveredChecks and `npm run checks`', () => {
  const scripts = {
    ci: 'npm run ci:core && npm run test:stories',
    'ci:core': 'npm run lint && npm run checks && npm run test:affected',
    checks: 'tsx scripts/run-checks.ts',
    lint: 'eslint .',
    'check:b': 'x',
    'check:a': 'x',
    'check:speckit': 'x',
    'gen:a': 'x',
  };

  it('lists every check script in name order, without the one that needs a pull request', () => {
    expect(discoveredChecks(scripts)).toEqual(['check:a', 'check:b']);
  });

  it('counts the discovered checks as run by ci, and not the excluded one', () => {
    const text = expandScript(scripts, 'ci');
    expect(text).toContain('npm run check:a');
    expect(text).toContain('npm run check:b');
    expect(text).not.toContain('npm run check:speckit');
  });

  it('runs every check and names the ones that failed', () => {
    const ran: string[] = [];
    const results = runChecks(['check:a', 'check:b', 'check:c'].map((label) => ({ label })), ({ label: name }) => {
      ran.push(name);
      return name !== 'check:b';
    });
    expect(ran).toEqual(['check:a', 'check:b', 'check:c']);
    expect(results.filter((r) => !r.ok).map((r) => r.name)).toEqual(['check:b']);
  });

  it('finds the repository checks in package.json, including the ones the budgets and AC checks rely on', async () => {
    const { readFileSync } = await import('node:fs');
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { scripts: Record<string, string> };
    const names = discoveredChecks(pkg.scripts);
    expect(names).toContain('check:budgets');
    expect(names).toContain('check:sections');
    expect(names).not.toContain('check:speckit');
    expect(pkg.scripts['ci:core']).not.toMatch(/check:/);
  });
});
