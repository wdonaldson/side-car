import { describe, expect, it } from 'vitest';
import { BROWSERS, playwrightProjects, projectNameFor, selectedBrowsers, vitestProjects, VIEWPORTS, type RepoFs } from '../lib/projects.js';
import type { Manifest, Section } from '../check-sections.js';

const section = (id: string, over: Partial<Section> = {}): Section => ({
  id,
  tier: 1,
  paths: [`server/src/sections/${id}`, `web/src/sections/${id}`, `e2e/${id}`],
  dependsOn: [],
  epics: ['F13'],
  namespace: `prdash:${id}`,
  suites: { unit: id, proof: { kind: 'e2e', path: `e2e/${id}` } },
  ...over,
});

const manifest: Manifest = {
  version: 1,
  sections: [
    section('storage'),
    section('sync', { tier: 3 }),
    section('connectors', { tier: 2, suites: { unit: 'connectors', proof: { kind: 'integration', path: 'server/src/sections/connectors/test/contract' } } }),
    section('shell', { tier: 'web', paths: ['web/src/shell', 'e2e/shell'] }),
  ],
};

const fsWith = (paths: string[], dirs: Record<string, string[]> = {}): RepoFs => ({
  exists: (p) => paths.includes(p),
  listDirs: (p) => dirs[p] ?? [],
});

const base = ['packages/core', 'packages/contracts', 'packages/shared', 'scripts', 'server', 'web'];

describe('vitestProjects', () => {
  it('makes one project per section that has code, named after the section', () => {
    const projects = vitestProjects(manifest, fsWith([...base, 'server/src/sections/storage', 'web/src/shell']));
    const names = projects.map((p) => p.name);
    expect(names).toContain('storage');
    expect(names).toContain('shell');
    expect(names).not.toContain('sync');
    expect(names).not.toContain('connectors');
  });

  it('includes only the existing, non-e2e paths of a section, and only .test files', () => {
    const projects = vitestProjects(manifest, fsWith([...base, 'server/src/sections/storage', 'e2e/storage']));
    const storage = projects.find((p) => p.name === 'storage');
    expect(storage?.include).toEqual(['server/src/sections/storage/**/*.test.{ts,tsx}']);
  });

  it('adds core, contracts, shared and scripts when they exist', () => {
    const names = vitestProjects(manifest, fsWith(base)).map((p) => p.name);
    expect(names).toEqual(expect.arrayContaining(['core', 'contracts', 'shared', 'scripts']));
    expect(vitestProjects(manifest, fsWith(['scripts'])).map((p) => p.name)).toEqual(['scripts']);
  });

  it('adds one project per mocks/* package, and ignores mocks/scenarios (no package.json)', () => {
    const fs = fsWith([...base, 'mocks/github/package.json', 'mocks/ado/package.json'], { mocks: ['github', 'scenarios', 'ado'] });
    const names = vitestProjects(manifest, fs).map((p) => p.name);
    expect(names).toEqual(expect.arrayContaining(['mock-github', 'mock-ado']));
    expect(names).not.toContain('mock-scenarios');
    const github = vitestProjects(manifest, fs).find((p) => p.name === 'mock-github');
    expect(github?.include).toEqual(['mocks/github/**/*.test.{ts,tsx}']);
  });

  it('keeps server and web as catch-alls that leave out section code', () => {
    const projects = vitestProjects(manifest, fsWith([...base, 'server/src/sections/storage', 'web/src/shell']));
    const server = projects.find((p) => p.name === 'server');
    expect(server?.include).toEqual(['server/**/*.test.{ts,tsx}']);
    expect(server?.exclude).toContain('server/src/sections/storage/**');
    const web = projects.find((p) => p.name === 'web');
    expect(web?.exclude).toContain('web/src/shell/**');
  });

  it('never names the same project twice', () => {
    const names = vitestProjects(manifest, fsWith([...base, 'server/src/sections/storage', 'web/src/shell'])).map((p) => p.name);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('playwrightProjects', () => {
  it('makes phone, tablet and desktop projects for each section whose e2e folder exists', () => {
    const projects = playwrightProjects(manifest, fsWith(['e2e/shell', 'e2e/storage']));
    expect(projects.map((p) => p.name)).toEqual(['storage-phone', 'storage-tablet', 'storage-desktop', 'shell-phone', 'shell-tablet', 'shell-desktop']);
    expect(projects[0]).toMatchObject({ section: 'storage', testDir: 'e2e/storage', viewport: 'phone' });
  });

  it('skips sections whose proof is not Playwright, and sections with no e2e folder', () => {
    expect(playwrightProjects(manifest, fsWith(['e2e/connectors']))).toEqual([]);
  });

  it('uses the three viewports of ADR-0018', () => {
    expect(VIEWPORTS.phone).toEqual({ width: 390, height: 844, hasTouch: true });
    expect(VIEWPORTS.tablet).toEqual({ width: 768, height: 1024, hasTouch: true });
    expect(VIEWPORTS.desktop).toEqual({ width: 1440, height: 900, hasTouch: false });
  });
});

describe('browsers', () => {
  it('defaults to Chromium, and `all` is Chromium, Firefox and WebKit', () => {
    expect(selectedBrowsers(undefined).map((b) => b.id)).toEqual(['chromium']);
    expect(selectedBrowsers('').map((b) => b.id)).toEqual(['chromium']);
    expect(selectedBrowsers('all').map((b) => b.id)).toEqual(['chromium', 'firefox', 'webkit']);
  });

  it('takes a list, including Edge, and names an unknown browser', () => {
    expect(selectedBrowsers('webkit, msedge').map((b) => b.id)).toEqual(['webkit', 'msedge']);
    expect(() => selectedBrowsers('opera')).toThrow(/unknown browser opera. Known: chromium, firefox, webkit, msedge/);
  });

  it('keeps the plain project name for Chromium and adds the browser for the others', () => {
    expect(projectNameFor('shell-phone', 'chromium')).toBe('shell-phone');
    expect(projectNameFor('shell-phone', 'webkit')).toBe('shell-phone-webkit');
  });

  it('gives WebKit an iPhone profile for the phone viewport, and Edge its channel', () => {
    expect(BROWSERS.find((b) => b.id === 'webkit')?.phoneDevice).toBe('iPhone 14');
    expect(BROWSERS.find((b) => b.id === 'msedge')).toMatchObject({ engine: 'chromium', channel: 'msedge', core: false });
  });
});
