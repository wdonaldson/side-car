// Screenshots as PR evidence and as spec visuals, from the same test runs (ADR-0018, constitution IX). One helper, so a
// shot always knows which AC it proves and a script can build the PR's Evidence block from what the run wrote.
//
//   PRDASH_EVIDENCE=1            every `shot()` writes a JPEG to `reports/evidence/` and a manifest entry beside it
//   PRDASH_EVIDENCE=<dir>        the same, into <dir>
//   PRDASH_SHOTS_SPEC=F02        the shots of ACs of feature F02 are written as PNGs into `docs/visuals/F02-*/`
//                                (`npm run shots:spec -- F02` sets it and runs only the tests tagged for F02)
//
// With neither set, `shot()` does nothing, so a normal run is not slower. `npm run evidence` reads the manifest.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { MANIFEST_DIR, evidenceDir, specDir, specShotName, viewportOf, type ShotEntry } from '../../scripts/lib/shots.js';

export { MANIFEST_DIR };

export interface ShotOptions {
  fullPage?: boolean;
  /** Runs in the page before the shot: hide a machine-specific path, for one. */
  prepare?: (page: Page) => Promise<void>;
}

/**
 * Takes the shot for `ac` named `name` (kebab-case, no extension). `ac` is the AC the test proves; pass "" only for a
 * shot that proves none, which the Evidence block lists apart.
 */
export async function shot(page: Page, testInfo: { project: { name: string }; title: string }, ac: string, name: string, options: ShotOptions = {}): Promise<void> {
  const evidence = evidenceDir();
  const spec = ac === '' || process.env['PRDASH_SHOTS_SPEC'] === undefined || !ac.startsWith(`AC-${process.env['PRDASH_SHOTS_SPEC']}-`) ? undefined : specDir();
  if (evidence === undefined && spec === undefined) return;
  await options.prepare?.(page);
  const project = testInfo.project.name;
  const viewport = viewportOf(project);
  const full = options.fullPage === true;
  if (evidence !== undefined) {
    mkdirSync(join(evidence, MANIFEST_DIR), { recursive: true });
    const file = `${ac === '' ? 'no-ac' : ac}--${name}--${project}.jpg`;
    await page.screenshot({ path: join(evidence, file), type: 'jpeg', quality: 55, fullPage: full });
    const entry: ShotEntry = { ac, name, viewport, project, test: testInfo.title, file };
    writeFileSync(join(evidence, MANIFEST_DIR, `${file}.json`), `${JSON.stringify(entry)}\n`);
  }
  if (spec !== undefined) await page.screenshot({ path: join(spec, specShotName(name, viewport)), type: 'png', fullPage: full });
}
