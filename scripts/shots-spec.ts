/**
 * shots:spec re-takes the spec visuals of one feature from the built app (constitution IX, ADR-0018):
 *
 *   npm run shots:spec -- F02        runs the Playwright tests tagged @AC-F02-*, with PRDASH_SHOTS_SPEC=F02, so each
 *                                    shot() of an F02 AC rewrites its picture in docs/visuals/F02-*
 *
 * Only shots whose AC belongs to the feature are written, desktop plain (`queue-why-ranked.png`) and the other
 * viewports with their name (`history-phone.png`). Set PRDASH_E2E_CHANNEL=chrome to use an installed Chrome.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const FEATURE = /^F\d{2}$/;

/** The `docs/visuals/` folder of a feature id, or undefined. */
export function visualsFolder(feature: string, folders: readonly string[]): string | undefined {
  return folders.find((d) => d === feature || d.startsWith(`${feature}-`));
}

export function main(args: string[], root = fileURLToPath(new URL('..', import.meta.url))): number {
  const feature = args[0]?.toUpperCase();
  if (feature === undefined || !FEATURE.test(feature)) {
    process.stderr.write('Usage: npm run shots:spec -- F02 (a feature id: F and two digits).\n');
    return 2;
  }
  const base = `${root}docs/visuals`;
  const folder = existsSync(base) ? visualsFolder(feature, readdirSync(base)) : undefined;
  if (folder === undefined) {
    process.stderr.write(`No folder docs/visuals/${feature}-* . Fix: create it (it is named after the feature, as docs/visuals/F02-full-queue-and-ranking is).\n`);
    return 2;
  }
  const r = spawnSync('npx', ['playwright', 'test', '--grep', `@AC-${feature}-`], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, PRDASH_SHOTS_SPEC: feature },
    shell: process.platform === 'win32',
  });
  if (r.error !== undefined) throw r.error;
  process.stdout.write(`Shots of ${feature} are in docs/visuals/${folder}. Review the diff before committing.\n`);
  return r.status ?? 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
