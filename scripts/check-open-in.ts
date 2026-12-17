/**
 * check:open-in (F05 T017, AC-F05-3.1, FR-015). Wherever a PR is shown, the user can open it on its platform in a new tab, the one
 * way: the shared `OpenInPlatform` component (or, for a dense row, the registered compact anchor).
 *   1. `scripts/open-in-surfaces.json` lists every PR surface. A built one names its file and how it links (`component`: renders
 *      `<OpenInPlatform`; `anchor`: an `<a>` with `target="_blank"` and `rel="noopener noreferrer"`);
 *   2. a pending one (a screen another feature has not built yet) names the task that builds it and its file, which must not
 *      exist yet; when the file appears the entry must be registered as built;
 *   3. a screen under web/src that renders `<OpenInPlatform` must be in the registry (the shell header and the component itself excepted);
 *   4. no anchor in web/src opens a new tab without `rel="noopener noreferrer"`.
 * Every problem names the file and ends with the fix.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export interface Surface {
  id: string;
  label: string;
  file: string;
  via?: 'component' | 'anchor';
  /** The task that builds the screen; present for a screen that does not exist yet. */
  pending?: string;
}

export interface OpenInInput {
  registry: Surface[];
  /** The registered files (repo-relative path to content); a missing file is absent. */
  files: Record<string, string | undefined>;
  /** Every web/src source file that is not a test or a story. */
  webFiles: Record<string, string>;
}

const EXEMPT = new Set(['web/src/ui/OpenInPlatform.tsx', 'web/src/ui/index.ts', 'web/src/shell/app/ScreenHeader.tsx', 'web/src/shell/app/AboutScreen.tsx']);
const TASK = /\bT\d{3}\b|specs\/\d{3}/;

const hasComponent = (s: string): boolean => /<OpenInPlatform\b/.test(s);
/** The opening tags of anchors that ask for a new tab. */
const newTabAnchors = (s: string): string[] => [...s.matchAll(/<a\b[^>]*?>/gs)].map((m) => m[0]).filter((t) => /target=["{]\s*["']?_blank/.test(t));

export function checkOpenIn(input: OpenInInput): string[] {
  const problems: string[] = [];
  const registered = new Set(input.registry.map((s) => s.file));
  for (const s of input.registry) {
    const src = input.files[s.file];
    if (s.pending !== undefined) {
      if (!TASK.test(s.pending)) problems.push(`${s.label} (${s.file}) is pending but names no task. Fix: say which task builds it, for example "F03 T015".`);
      if (src !== undefined) problems.push(`${s.label}: ${s.file} now exists. Fix: register it as built in scripts/open-in-surfaces.json ("via": "component" or "anchor") and remove "pending".`);
      continue;
    }
    if (src === undefined) {
      problems.push(`${s.label}: ${s.file} does not exist. Fix: correct the path in scripts/open-in-surfaces.json, or mark the surface pending with its task.`);
      continue;
    }
    if (s.via === 'anchor') {
      const anchors = newTabAnchors(src);
      if (anchors.length === 0) problems.push(`${s.label} (${s.file}) has no anchor that opens a new tab. Fix: link out with target="_blank" and rel="noopener noreferrer", or use OpenInPlatform and register "via": "component".`);
      else if (anchors.some((a) => !/rel=["{]\s*["']?noopener noreferrer/.test(a))) problems.push(`${s.label} (${s.file}) opens a new tab without rel="noopener noreferrer". Fix: add it.`);
    } else if (!hasComponent(src)) {
      problems.push(`${s.label} (${s.file}) does not render OpenInPlatform. Fix: use the shared OpenInPlatform component from the ui section.`);
    }
  }
  for (const [file, src] of Object.entries(input.webFiles)) {
    if (EXEMPT.has(file)) continue;
    if (hasComponent(src) && !registered.has(file)) problems.push(`${file} renders OpenInPlatform but is not in scripts/open-in-surfaces.json. Fix: register it as a PR surface.`);
    if (newTabAnchors(src).some((a) => !/rel=["{]\s*["']?noopener noreferrer/.test(a))) problems.push(`${file} has an anchor that opens a new tab without rel="noopener noreferrer". Fix: add it (or use OpenInPlatform).`);
  }
  return problems;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx$/.test(e) && !/\.(test|stories)\.tsx$/.test(e)) out.push(p);
  }
  return out;
}

export function main(): number {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const registry = (JSON.parse(readFileSync(`${root}scripts/open-in-surfaces.json`, 'utf8')) as { surfaces: Surface[] }).surfaces;
  const files: Record<string, string | undefined> = {};
  for (const s of registry) files[s.file] = existsSync(`${root}${s.file}`) ? readFileSync(`${root}${s.file}`, 'utf8') : undefined;
  const webFiles: Record<string, string> = {};
  for (const p of walk(`${root}web/src`)) webFiles[p.slice(root.length)] = readFileSync(p, 'utf8');
  const problems = checkOpenIn({ registry, files, webFiles });
  if (problems.length > 0) {
    process.stderr.write(`check:open-in failed with ${problems.length} problem${problems.length === 1 ? '' : 's'}:\n${problems.map((p) => `  - ${p}`).join('\n')}\n`);
    return 1;
  }
  const pending = registry.filter((s) => s.pending !== undefined).length;
  process.stdout.write(`check:open-in: ${registry.length - pending} PR surfaces link out the one way, ${pending} pending with their task.\n`);
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main();
