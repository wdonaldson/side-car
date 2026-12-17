import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';
import type { Manifest } from './scripts/check-sections.js';
import { vitestProjects } from './scripts/lib/projects.js';
import { diskFs } from './scripts/lib/repo-fs.js';
import { testTimeouts } from './scripts/lib/test-time.js';

// One Vitest project per section that has code, plus core, contracts, shared, scripts, server, web and every
// mocks/* package. Generated from sections.json (ADR-0007, ADR-0018); add a section there, not here.
const root = fileURLToPath(new URL('.', import.meta.url));
const manifest = JSON.parse(readFileSync(`${root}sections.json`, 'utf8')) as Manifest;

export default defineConfig({
  test: {
    passWithNoTests: true,
    projects: vitestProjects(manifest, diskFs(root)).map((p) => ({
      test: {
        name: p.name,
        root,
        include: p.include,
        exclude: [...configDefaults.exclude, ...p.exclude],
        passWithNoTests: true,
        // No test reads the host's power or network (#212): on a laptop on battery the worker would hold every run. Child
        // processes a test starts (the PM2 launcher) inherit it. A test that wants a state injects a fake environment.
        env: { PRDASH_HOST_ENVIRONMENT: 'none' },
        ...testTimeouts(), // slower on Windows, and by PRDASH_TEST_TIME_SCALE (#258)
      },
    })),
  },
});
