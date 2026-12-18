import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { ERROR_LINES, SIZE_EXCEPTIONS, WARN_LINES } from './lib/size-limits.js';

/**
 * report:hotspots (F00 T097, ADR-0025). Prints the files touched by the most merged changes on the main branch in the last days, so a file that
 * every change edits shows early, while it is still one file. A report, not a gate: it always exits 0.
 *
 *   npm run report:hotspots            the last 7 days, the top 15
 *   npm run report:hotspots -- 14 30   the last 14 days, the top 30
 */

export interface Hotspot {
  file: string;
  changes: number;
}

/** Counts, per file, the changes of a `git log --name-only --pretty=format:@<hash>` output (a file is counted once per change). */
export function countByFile(log: string): Hotspot[] {
  const counts = new Map<string, number>();
  let seen = new Set<string>();
  for (const line of log.split('\n')) {
    if (line.startsWith('@')) {
      seen = new Set();
    } else if (line.trim() !== '' && !seen.has(line)) {
      seen.add(line);
      counts.set(line, (counts.get(line) ?? 0) + 1);
    }
  }
  return [...counts].map(([file, changes]) => ({ file, changes })).sort((a, b) => b.changes - a.changes || a.file.localeCompare(b.file));
}

/** Files that are not worth a line: lock files, generated packs and the like change with every PR for reasons that are not a design problem. */
const NOISE = [/(^|\/)package-lock\.json$/, /^packs\//, /^docs\/.*\.png$/, /\.snap$/, /^specs\//];

export function render(rows: readonly (Hotspot & { lines: number | undefined })[], days: number, exceptions: Readonly<Record<string, string>> = SIZE_EXCEPTIONS): string {
  if (rows.length === 0) return `No merged changes on the main branch in the last ${days} days.\n`;
  const width = Math.max(...rows.map((r) => r.file.length));
  const out = [`Files touched by the most merged changes in the last ${days} days:`, ''];
  for (const r of rows) {
    const size = r.lines === undefined ? '' : `${String(r.lines).padStart(5)} lines`;
    const flag =
      r.lines === undefined ? '' : exceptions[r.file] !== undefined ? `  (exception, ${exceptions[r.file]})` : r.lines > ERROR_LINES ? '  OVER THE LIMIT' : r.lines > WARN_LINES ? '  long' : '';
    out.push(`${String(r.changes).padStart(4)}  ${r.file.padEnd(width)}  ${size}${flag}`);
  }
  out.push('', `A file that many changes edit is a wiring list or a monolith: split it so each change adds a file (ADR-0025). Limits: warn at ${WARN_LINES} lines, fail at ${ERROR_LINES}.`);
  return out.join('\n') + '\n';
}

function main(): void {
  const days = Number(process.argv[2] ?? 7);
  const top = Number(process.argv[3] ?? 15);
  const ref = ['origin/main', 'main', 'HEAD'].find((r) => {
    try {
      execFileSync('git', ['rev-parse', '--verify', '--quiet', r], { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  });
  if (ref === undefined) {
    process.stdout.write('report:hotspots: no git history to read.\n');
    return;
  }
  const log = execFileSync('git', ['log', ref, '--first-parent', '-m', `--since=${days}.days`, '--name-only', '--pretty=format:@%h'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const rows = countByFile(log)
    .filter((h) => !NOISE.some((n) => n.test(h.file)))
    .slice(0, top)
    .map((h) => ({ ...h, lines: existsSync(h.file) ? readFileSync(h.file, 'utf8').split('\n').length - 1 : undefined }));
  process.stdout.write(render(rows, days));
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) main();
