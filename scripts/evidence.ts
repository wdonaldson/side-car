/**
 * evidence: builds the PR's Evidence block from the shots a test run wrote (ADR-0018). `shot()` in
 * e2e/support/shots.ts writes each picture and one manifest entry; this reads them and prints Markdown grouped by AC,
 * one row per picture with its phone, tablet and desktop files. Pictures are attached to the PR, not committed
 * (skills/prdash-contributing), so the block lists the files to attach.
 *
 *   PRDASH_EVIDENCE=1 npm run e2e -- --grep @AC-F02-1.1
 *   npm run evidence [-- <folder>]        (default reports/evidence)
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export interface ShotEntry {
  ac: string;
  name: string;
  viewport: string;
  project: string;
  test: string;
  file: string;
}

const VIEWPORTS = ['phone', 'tablet', 'desktop'] as const;

export function readManifest(dir: string): ShotEntry[] {
  const manifest = join(dir, '.shots');
  if (!existsSync(manifest)) return [];
  return readdirSync(manifest)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(manifest, f), 'utf8')) as ShotEntry);
}

/** The Evidence block: one section per AC (ACs in order, shots with no AC last), one row per shot, a column per viewport. */
export function evidenceBlock(entries: readonly ShotEntry[], dir = 'reports/evidence'): string {
  if (entries.length === 0) return `No shots in ${dir}. Run the tests with PRDASH_EVIDENCE=1, for example \`PRDASH_EVIDENCE=1 npm run e2e -- --grep @AC-F02-1.1\`.\n`;
  const acs = [...new Set(entries.map((e) => e.ac))].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b, undefined, { numeric: true })));
  const out = ['## Evidence', '', `Attach these files from \`${dir}\` to the pull request.`, ''];
  for (const ac of acs) {
    out.push(ac === '' ? '### Not tied to an AC' : `### ${ac}`, '', '| Shot | Phone (390) | Tablet (768) | Desktop (1440) |', '|---|---|---|---|');
    const mine = entries.filter((e) => e.ac === ac);
    for (const name of [...new Set(mine.map((e) => e.name))]) {
      const cells = VIEWPORTS.map((v) => {
        const files = mine.filter((e) => e.name === name && e.viewport === v).map((e) => `\`${e.file}\``);
        return files.length === 0 ? 'none' : files.join('<br>');
      });
      out.push(`| ${name} | ${cells.join(' | ')} |`);
    }
    out.push('');
  }
  return `${out.join('\n')}`;
}

export function main(args: string[], root = fileURLToPath(new URL('..', import.meta.url))): number {
  const dir = args.find((a) => !a.startsWith('--')) ?? 'reports/evidence';
  const entries = readManifest(join(root, dir));
  const block = evidenceBlock(entries, dir);
  process.stdout.write(`${block}\n`);
  if (entries.length === 0) return 1;
  mkdirSync(join(root, dir), { recursive: true });
  writeFileSync(join(root, dir, 'EVIDENCE.md'), `${block}\n`);
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
