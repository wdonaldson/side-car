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
