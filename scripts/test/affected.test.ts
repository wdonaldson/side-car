import { describe, expect, it } from 'vitest';
import { budgetFor, formatSummary, parseChangedFiles, planAffected } from '../affected.js';
import type { Manifest, Section } from '../check-sections.js';
import type { RepoFs } from '../lib/projects.js';

const section = (id: string, tier: Section['tier'], dependsOn: string[] = [], over: Partial<Section> = {}): Section => ({
  id,
  tier,
  paths: tier === 'web' ? [`web/src/${id}`, `e2e/${id}`] : [`server/src/sections/${id}`, `web/src/sections/${id}`, `e2e/${id}`],
  dependsOn,
  epics: ['F13'],
  namespace: `prdash:${id}`,
  suites: { unit: id, proof: { kind: 'e2e', path: `e2e/${id}` } },
  ...over,
});

const manifest: Manifest = {
  version: 1,
  sections: [
    section('storage', 1, ['core']),
    section('settings', 1, ['storage']),
    section('sync', 3, ['storage', 'settings']),
    section('focus', 6, ['sync']),
    section('service', 7, ['storage', 'settings', 'sync', 'focus']),
    section('shell', 'web', ['shared']),
  ],
};

const everything = [
  'packages/core',
  'packages/contracts',
  'packages/shared',
  'scripts',
  'server',
  'web',
  'mocks/github/package.json',
  ...manifest.sections.flatMap((s) => s.paths),
  'server/src/sections/storage',
  'server/src/sections/settings',
  'server/src/sections/sync',
  'server/src/sections/focus',
  'server/src/sections/service',
  'web/src/shell',
];
const fs: RepoFs = { exists: (p) => everything.includes(p), listDirs: (p) => (p === 'mocks' ? ['github', 'scenarios'] : []) };

const plan = (changed: string[]) => planAffected(changed, manifest, fs);

describe('planAffected @AC-F00-8.2', () => {
  it('runs a one-section change plus its dependents, core and contracts, and nothing else', () => {
    const p = plan(['server/src/sections/sync/domain/dedupe.ts']);
    expect(p.all).toBe(false);
    expect(p.changed).toEqual(['sync']);
    expect(p.sections).toEqual(['sync', 'focus', 'service']);
    expect(p.vitest).toEqual(['sync', 'focus', 'service', 'core', 'contracts']);
    expect(p.playwright).toEqual(['sync-phone', 'sync-tablet', 'sync-desktop', 'focus-phone', 'focus-tablet', 'focus-desktop', 'service-phone', 'service-tablet', 'service-desktop']);
  });

  it('follows dependents transitively', () => {
    expect(plan(['server/src/sections/storage/index.ts']).sections).toEqual(['storage', 'settings', 'sync', 'focus', 'service']);
  });

  it('does not add sections that the changed one depends on', () => {
    expect(plan(['server/src/sections/focus/app/x.ts']).sections).toEqual(['focus', 'service']);
  });

  it('maps a changed e2e spec and a changed web screen to their section', () => {
    expect(plan(['e2e/sync/queue.spec.ts']).changed).toEqual(['sync']);
    expect(plan(['web/src/sections/sync/Queue.tsx']).changed).toEqual(['sync']);
    expect(plan(['web/src/shell/Shell.tsx']).sections).toEqual(['shell']);
  });

  it.each(['packages/core/src/logger.ts', 'packages/contracts/src/index.ts', 'packages/shared/src/index.ts'])(
    'runs everything when %s changes (core, contracts and shared affect every section)',
    (path) => {
      const p = plan([path]);
      expect(p.all).toBe(true);
      expect(p.reason).toContain(path);
      expect(p.vitest).toEqual(expect.arrayContaining(['storage', 'sync', 'core', 'contracts', 'shared', 'scripts', 'server', 'web', 'mock-github']));
      expect(p.playwright).toHaveLength(18);
    },
  );

  it.each(['sections.json', 'vitest.config.ts', 'playwright.config.ts', 'package.json', 'package-lock.json', 'tsconfig.base.json', 'eslint.config.js', 'scripts/lib/projects.ts', 'fixtures/github/pr.json', 'server/src/registrations.ts', 'mocks/github/src/server.ts', 'e2e/support/shot.ts'])(
    'runs everything when %s changes',
    (path) => {
      expect(plan([path]).all).toBe(true);
    },
  );

  it('runs only the scripts project when a script changes', () => {
    const p = plan(['scripts/check-ac.ts']);
    expect(p.all).toBe(false);
    expect(p.vitest).toEqual(['scripts', 'core', 'contracts']);
    expect(p.playwright).toEqual([]);
  });

  it.each(['tools/eslint-rules/no-raw-setting.ts', '.dependency-cruiser.cjs', '.stylelintrc.json'])('runs only the scripts project when a fitness-check rule file (%s) changes', (file) => {
    const p = plan([file]);
    expect(p.all).toBe(false);
    expect(p.vitest).toEqual(['scripts', 'core', 'contracts']);
    expect(p.ignored).toEqual([]);
  });

  it('runs the server project and all e2e when server code outside a section changes', () => {
    const p = plan(['server/src/app.ts']);
    expect(p.all).toBe(false);
    expect(p.vitest).toEqual(['server', 'core', 'contracts']);
    expect(p.playwright).toHaveLength(18);
  });

  it('runs no section for documentation, specs and skills', () => {
    const p = plan(['docs/architecture.md', 'specs/000-architecture-foundation/tasks.md', 'README.md', 'skills/prdash-tests/SKILL.md']);
    expect(p.all).toBe(false);
    expect(p.sections).toEqual([]);
    expect(p.vitest).toEqual(['core', 'contracts']);
    expect(p.playwright).toEqual([]);
    expect(p.ignored).toHaveLength(4);
  });

  it('lists a section once however many of its files changed', () => {
    expect(plan(['server/src/sections/sync/a.ts', 'server/src/sections/sync/b.ts', 'e2e/sync/c.spec.ts']).changed).toEqual(['sync']);
  });

  it('says why when everything runs', () => {
    expect(plan(['sections.json']).reason).toMatch(/sections\.json.*every project/);
  });
});

describe('parseChangedFiles', () => {
  it('joins tracked and untracked output, drops blanks, and removes duplicates', () => {
    expect(parseChangedFiles('a.ts\nb.ts\n', 'b.ts\nc.ts\n\n')).toEqual(['a.ts', 'b.ts', 'c.ts']);
  });
});

describe('budgets and the summary', () => {
  it('has a 90 s budget for the Vitest gate and 3 minutes for e2e', () => {
    expect(budgetFor('vitest')).toBe(90_000);
    expect(budgetFor('playwright')).toBe(180_000);
  });

  it('prints projects, time and budget, and says when it is within budget', () => {
    expect(formatSummary({ tool: 'vitest', projects: 3, ms: 4200, passed: true })).toBe('affected vitest: 3 projects, 4.2 s of 90 s budget: within budget');
  });

  it('warns when over budget, and says when the run failed', () => {
    expect(formatSummary({ tool: 'playwright', projects: 1, ms: 200_000, passed: true })).toMatch(/200 s of 180 s budget: OVER BUDGET.*fix the slowest tests, never skip/);
    expect(formatSummary({ tool: 'vitest', projects: 1, ms: 1000, passed: false })).toMatch(/FAILED/);
  });
});
