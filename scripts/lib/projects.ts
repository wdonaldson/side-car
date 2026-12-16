/**
 * Test projects generated from sections.json (ADR-0018): one Vitest project per section that has code, one per
 * library package and mock, and one Playwright project per section with an e2e folder at each of three viewports.
 * Pure functions over a small file-system view, so they are tested without touching the disk. Used by
 * vitest.config.ts, playwright.config.ts and scripts/affected.ts.
 */
import type { Manifest, Section } from '../check-sections.js';

export interface RepoFs {
  /** Whether a repository-relative path exists. */
  exists(path: string): boolean;
  /** The names of the sub-directories of a repository-relative directory (empty when it does not exist). */
  listDirs(path: string): string[];
}

export interface VitestProject {
  name: string;
  include: string[];
  exclude: string[];
}

export type ViewportName = 'phone' | 'tablet' | 'desktop';

export interface PlaywrightProject {
  name: string;
  section: string;
  testDir: string;
  viewport: ViewportName;
}

/** Phone, tablet and desktop (ADR-0018, constitution XII). */
export const VIEWPORTS: Record<ViewportName, { width: number; height: number; hasTouch: boolean }> = {
  phone: { width: 390, height: 844, hasTouch: true },
  tablet: { width: 768, height: 1024, hasTouch: true },
  desktop: { width: 1440, height: 900, hasTouch: false },
};

/**
 * The browsers the Playwright suites and the story tests run in (constitution XII). One list: add a line to add a
 * browser (Edge is here, off by default). `device` is a name from Playwright's device registry; `phoneDevice`
 * replaces it at the phone viewport (WebKit's iPhone profile is the closest to mobile Safari).
 */
export interface BrowserDef {
  id: string;
  engine: 'chromium' | 'firefox' | 'webkit';
  device: string;
  phoneDevice?: string;
  /** An installed browser to drive instead of the bundled engine (Edge). */
  channel?: string;
  /** Part of `PRDASH_E2E_BROWSERS=all`. */
  core: boolean;
}

export const BROWSERS: readonly BrowserDef[] = [
  { id: 'chromium', engine: 'chromium', device: 'Desktop Chrome', core: true },
  { id: 'firefox', engine: 'firefox', device: 'Desktop Firefox', core: true },
  { id: 'webkit', engine: 'webkit', device: 'Desktop Safari', phoneDevice: 'iPhone 14', core: true },
  { id: 'msedge', engine: 'chromium', device: 'Desktop Edge', channel: 'msedge', core: false },
];

/** `PRDASH_E2E_BROWSERS`: unset means Chromium only; `all` the core three; otherwise a comma list of ids. */
export function selectedBrowsers(value: string | undefined): BrowserDef[] {
  const asked = (value ?? '').trim();
  if (asked === '') return BROWSERS.filter((b) => b.id === 'chromium');
  if (asked === 'all') return BROWSERS.filter((b) => b.core);
  const ids = asked.split(',').map((x) => x.trim()).filter((x) => x !== '');
  const unknown = ids.filter((id) => !BROWSERS.some((b) => b.id === id));
  if (unknown.length > 0) throw new Error(`PRDASH_E2E_BROWSERS: unknown browser ${unknown.join(', ')}. Known: ${BROWSERS.map((b) => b.id).join(', ')}, or "all".`);
  return BROWSERS.filter((b) => ids.includes(b.id));
}

/** Chromium keeps the plain project name (what affected.ts and the docs say); the others add their id. */
export const projectNameFor = (name: string, browser: string): string => (browser === 'chromium' ? name : `${name}-${browser}`);

const TESTS = '**/*.test.{ts,tsx}';
const isE2e = (path: string): boolean => path === 'e2e' || path.startsWith('e2e/');

/** Library packages that are not sections but always have a project when they exist. */
const PACKAGES = ['core', 'contracts', 'shared'] as const;

export function vitestProjects(manifest: Manifest, fs: RepoFs): VitestProject[] {
  const projects: VitestProject[] = [];
  const sectionPaths: string[] = [];

  for (const s of manifest.sections) {
    const paths = s.paths.filter((p) => !isE2e(p));
    sectionPaths.push(...paths);
    const existing = paths.filter((p) => fs.exists(p));
    if (existing.length > 0) projects.push({ name: s.id, include: existing.map((p) => `${p}/${TESTS}`), exclude: [] });
  }
  for (const name of PACKAGES) {
    if (fs.exists(`packages/${name}`)) projects.push({ name, include: [`packages/${name}/${TESTS}`], exclude: [] });
  }
  if (fs.exists('scripts')) projects.push({ name: 'scripts', include: [`scripts/${TESTS}`], exclude: [] });
  for (const dir of fs.listDirs('mocks')) {
    if (fs.exists(`mocks/${dir}/package.json`)) projects.push({ name: `mock-${dir}`, include: [`mocks/${dir}/${TESTS}`], exclude: [] });
  }
  for (const root of ['server', 'web']) {
    if (!fs.exists(root)) continue;
    projects.push({
      name: root,
      include: [`${root}/${TESTS}`],
      exclude: sectionPaths.filter((p) => p.startsWith(`${root}/`)).map((p) => `${p}/**`),
    });
  }
  return projects;
}

const hasE2e = (s: Section): boolean => s.suites.proof.kind === 'e2e';

export function playwrightProjects(manifest: Manifest, fs: RepoFs): PlaywrightProject[] {
  const projects: PlaywrightProject[] = [];
  for (const s of manifest.sections) {
    if (!hasE2e(s) || !fs.exists(s.suites.proof.path)) continue;
    for (const viewport of Object.keys(VIEWPORTS) as ViewportName[]) {
      projects.push({ name: `${s.id}-${viewport}`, section: s.id, testDir: s.suites.proof.path, viewport });
    }
  }
  return projects;
}
