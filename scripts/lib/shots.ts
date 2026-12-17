// The settings and names behind e2e/support/shots.ts: which folder shots go to, and what a shot is called. Here, in the
// scripts project, so `npm run evidence`, `npm run shots:spec` and the shot helper agree and are tested without a browser.

import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { ShotEntry } from '../evidence.js';

export type { ShotEntry };

export const MANIFEST_DIR = '.shots';

/** The folder evidence goes to, or undefined when evidence is off. */
export function evidenceDir(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const v = env['PRDASH_EVIDENCE'];
  if (v === undefined || v === '' || v === '0' || v === 'false') return undefined;
  return v === '1' || v === 'true' ? 'reports/evidence' : v;
}

/** `docs/visuals/<feature folder>` for a feature id such as `F02`, or undefined when spec shots are off or the folder does not exist. */
export function specDir(env: NodeJS.ProcessEnv = process.env, root = ''): string | undefined {
  const feature = env['PRDASH_SHOTS_SPEC'];
  if (feature === undefined || feature === '') return undefined;
  const base = join(root, 'docs/visuals');
  if (!existsSync(base)) return undefined;
  const folder = readdirSync(base).find((d) => d === feature || d.startsWith(`${feature}-`));
  return folder === undefined ? undefined : join(base, folder);
}

export const viewportOf = (project: string): string => /(?:^|-)(phone|tablet|desktop)(?:-|$)/.exec(project)?.[1] ?? project;

/** The name a spec visual gets: the desktop shot is plain, the others say their viewport (as `history-phone.png` does). */
export const specShotName = (name: string, viewport: string): string => `${name}${viewport === 'desktop' ? '' : `-${viewport}`}.png`;
