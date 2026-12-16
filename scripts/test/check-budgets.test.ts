import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkBudgets, renderTable, END, START, type BudgetsInput, type Registry } from '../check-budgets.js';

const registry = (): Registry => ({
  version: 1,
  budgets: [
    { id: 'queue', name: 'Queue', target: '< 100 ms', limit: 100, unit: 'ms', check: 'perf:queue', file: 'e2e/perf/q.ts', status: 'active', runs: 'perf' },
    { id: 'diff', name: 'Diff', target: '< 2 s', limit: 2000, unit: 'ms', check: 'perf:diff', status: 'coming', after: 'the diff viewer', runs: 'perf' },
    { id: 'mem', name: 'Memory', target: '< 300 MB', limit: 300, unit: 'MB', check: 'perf:memory', file: 'e2e/perf/s.ts', status: 'active', runs: 'perf', pm2: { app: 'prdash-service', restart: '300M' } },
  ],
  behaviours: [{ id: 'offline', name: 'Offline', check: 'server/test/offline.test.ts', file: 'server/test/offline.test.ts', status: 'active' }],
});

const good = (over: Partial<BudgetsInput> = {}): BudgetsInput => ({
  registry: registry(),
  scripts: { ci: 'npm run lint && npm run check:budgets', perf: 'npm run perf:queue && npm run perf:memory', 'perf:queue': 'x', 'perf:memory': 'y' },
  exists: () => true,
  plan: 'Checks: `perf:queue`, `perf:diff`, `perf:memory`.',
  ecosystem: "{ name: 'prdash-service', max_memory_restart: '300M' }",
  doc: `${START}\n${renderTable(registry())}\n${END}`,
  ...over,
});

describe('checkBudgets @AC-F00-6.2', () => {
  it('accepts a registry whose checks exist, whose coming ones say what they wait for, and whose table is current', () => {
    expect(checkBudgets(good())).toEqual([]);
  });

  it('names a budget whose active check file is missing', () => {
    const problems = checkBudgets(good({ exists: (p) => p !== 'e2e/perf/q.ts' }));
    expect(problems).toEqual(['docs/architecture/budgets.json: "queue": e2e/perf/q.ts does not exist. Fix: add the check, or mark the budget coming.']);
  });

  it('fails a budget with no named check and a coming one with no section', () => {
    const r = registry();
    r.budgets[1] = { ...(r.budgets[1] as Registry['budgets'][number]), check: '', after: '' };
    const problems = checkBudgets(good({ registry: r, doc: `${START}\n${renderTable(r)}\n${END}` }));
    expect(problems.some((p) => p.includes('"diff" names no check'))).toBe(true);
    expect(problems.some((p) => p.includes('"diff" is coming but says nothing'))).toBe(true);
  });

  it('requires an active perf check to be a script that npm run perf runs, and keeps it out of ci', () => {
    const missing = checkBudgets(good({ scripts: { ci: 'npm run check:budgets', perf: 'npm run perf:memory', 'perf:memory': 'y' } }));
    expect(missing).toEqual(expect.arrayContaining([expect.stringContaining('"queue": "perf:queue" is not a script'), expect.stringContaining('"npm run perf" does not run perf:queue')]));
    const slow = checkBudgets(good({ scripts: { ci: 'npm run check:budgets && npm run perf:queue', perf: 'npm run perf:queue && npm run perf:memory', 'perf:queue': 'x', 'perf:memory': 'y' } }));
    expect(slow).toEqual([expect.stringContaining('perf:queue is in npm run ci')]);
  });

  it('requires ci to run the check itself', () => {
    expect(checkBudgets(good({ scripts: { ci: 'npm run lint', perf: 'npm run perf:queue && npm run perf:memory', 'perf:queue': 'x', 'perf:memory': 'y' } }))).toEqual([
      expect.stringContaining('does not run check:budgets'),
    ]);
  });

  it('fails when the plan names a check the registry dropped', () => {
    expect(checkBudgets(good({ plan: '`perf:queue` `bench:criteria`' }))).toEqual([expect.stringContaining('names bench:criteria but no budget has it')]);
  });

  it('fails when the PM2 ceiling differs from the memory budget', () => {
    expect(checkBudgets(good({ ecosystem: "{ name: 'prdash-service', max_memory_restart: '500M' }" }))).toEqual([expect.stringContaining('sets max_memory_restart 500M for prdash-service, the budget says 300M')]);
    expect(checkBudgets(good({ ecosystem: '{}' }))).toEqual([expect.stringContaining('(nothing)')]);
  });

  it('fails a stale or unmarked budgets table', () => {
    expect(checkBudgets(good({ doc: `${START}\nold\n${END}` }))).toEqual([expect.stringContaining('out of date')]);
    expect(checkBudgets(good({ doc: 'no markers' }))).toEqual([expect.stringContaining('markers are missing')]);
  });

  it('holds for the real repository', () => {
    const root = fileURLToPath(new URL('../../', import.meta.url));
    const read = (p: string): string => readFileSync(`${root}${p}`, 'utf8');
    const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
    const problems = checkBudgets({
      registry: JSON.parse(read('docs/architecture/budgets.json')),
      scripts: pkg.scripts,
      exists: (p) => { try { readFileSync(`${root}${p}`); return true; } catch { return false; } },
      plan: read('specs/000-architecture-foundation/plan.md'),
      ecosystem: read('ecosystem.config.cjs'),
      doc: read('docs/architecture/quality-attributes.md'),
    });
    expect(problems).toEqual([]);
  });
});
