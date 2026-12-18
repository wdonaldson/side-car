/**
 * check:secrets (AC-F00-5.2, ADR-0005). Fails when a token-shaped value is in a log, a SQLite database or an export file.
 * It uses the patterns the logger redacts with (`TOKEN_PATTERNS` in @prdash/core), so a shape one learns, the other
 * learns. It prints where the value is (file and line, or table, column and row) and its first four characters, never
 * the value.
 *
 *   tsx scripts/check-secrets.ts [path ...]
 *
 * With no paths it scans the repository's test data (fixtures, mock scenarios and the sample pack) and a `.review-queue/` data directory
 * if one is present. To scan your own data: `npm run check:secrets -- ~/.review-queue`.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { TOKEN_PATTERNS } from '@prdash/core';

export interface Finding {
  /** `file:line`, or `file: table.column row N` for a database. */
  where: string;
  pattern: string;
  /** The first four characters and the length: enough to find it, not enough to use it. */
  sample: string;
}

export interface ScanResult {
  findings: Finding[];
  /** Files that were scanned, relative to the root. */
  scanned: string[];
  /** Things the scan could not do, said plainly. */
  notes: string[];
}

const TEXT = /\.(log|jsonl|ndjson|json|txt|md|csv|ya?ml|sql)$/i;
const SQLITE = /\.(db|sqlite|sqlite3)$/i;
const ARCHIVE = /\.(zip|gz|tgz|tar|7z)$/i;
const MAX_TEXT_BYTES = 100 * 1024 * 1024;
const DEFAULT_ROOTS = ['.review-queue', 'fixtures', 'mocks/scenarios', 'e2e/fixtures', 'server/test/fixtures', 'packs/sample-pack.json'];

export function defaultRoots(root: string): string[] {
  const roots = DEFAULT_ROOTS.filter((r) => existsSync(resolve(root, r)));
  if (existsSync(join(root, 'mocks'))) {
    for (const d of readdirSync(join(root, 'mocks'))) if (existsSync(join(root, 'mocks', d, 'fixtures'))) roots.push(`mocks/${d}/fixtures`);
  }
  return roots;
}

const mask = (value: string): string => `${value.slice(0, 4)}…(${value.length} characters)`;

function matches(text: string): { pattern: string; value: string; index: number }[] {
  const out: { pattern: string; value: string; index: number }[] = [];
  for (const { name, pattern } of TOKEN_PATTERNS) {
    for (const m of text.matchAll(new RegExp(pattern.source, pattern.flags))) out.push({ pattern: name, value: m[0], index: m.index });
  }
  return out;
}

export function scanText(text: string, where: string): Finding[] {
  return matches(text).map(({ pattern, value, index }) => ({
    where: `${where}:${text.slice(0, index).split('\n').length}`,
    pattern,
    sample: mask(value),
  }));
}

type DatabaseSyncCtor = typeof import('node:sqlite').DatabaseSync;

async function scanSqlite(path: string, shown: string): Promise<{ findings: Finding[]; note?: string }> {
  let DatabaseSync: DatabaseSyncCtor;
  try {
    ({ DatabaseSync } = await import('node:sqlite'));
  } catch {
    return { findings: [], note: `${shown}: node:sqlite is not available in this Node, so the database was not scanned` };
  }
  const findings: Finding[] = [];
  try {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[];
      for (const { name } of tables) {
        const quoted = `"${name.replace(/"/g, '""')}"`;
        let row = 0;
        for (const r of db.prepare(`SELECT * FROM ${quoted}`).iterate() as Iterable<Record<string, unknown>>) {
          row += 1;
          for (const [column, value] of Object.entries(r)) {
            const text = typeof value === 'string' ? value : value instanceof Uint8Array ? Buffer.from(value).toString('latin1') : undefined;
            if (text === undefined) continue;
            for (const { pattern, value: hit } of matches(text)) {
              findings.push({ where: `${shown}: ${name}.${column} row ${row}`, pattern, sample: mask(hit) });
            }
          }
        }
      }
    } finally {
      db.close();
    }
  } catch {
    return { findings, note: `${shown}: could not be read as a SQLite database, so it was not scanned` };
  }
  return { findings };
}

function* walk(dir: string): Generator<string> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== 'node_modules' && e.name !== '.git') yield* walk(path);
    } else yield path;
  }
}

export async function scanRoots(root: string, roots: string[]): Promise<ScanResult> {
  const result: ScanResult = { findings: [], scanned: [], notes: [] };
  const present = roots.filter((r) => existsSync(resolve(root, r)));
  if (present.length === 0) {
    result.notes.push(`no data directory to scan (${roots.join(', ')}): no logs, databases or exports exist yet`);
    return result;
  }
  for (const r of present) {
    // resolve: an absolute path stays as it is (on Windows it may be on another drive than the repository)
    const base = resolve(root, r);
    const files = statSync(base).isDirectory() ? [...walk(base)] : [base];
    for (const file of files.sort()) {
      const shown = relative(root, file).split('\\').join('/');
      if (SQLITE.test(file)) {
        const { findings, note } = await scanSqlite(file, shown);
        result.findings.push(...findings);
        if (note !== undefined) result.notes.push(note);
        else result.scanned.push(shown);
      } else if (ARCHIVE.test(file)) {
        result.notes.push(`${shown}: archive not scanned; export it as JSON to scan it`);
      } else if (TEXT.test(file)) {
        if (statSync(file).size > MAX_TEXT_BYTES) {
          result.notes.push(`${shown}: larger than ${MAX_TEXT_BYTES / 1024 / 1024} MB, not scanned`);
          continue;
        }
        result.findings.push(...scanText(readFileSync(file, 'utf8'), shown));
        result.scanned.push(shown);
      }
    }
  }
  return result;
}

async function main(args: string[]): Promise<number> {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const roots = args.length > 0 ? args : defaultRoots(root);
  const res = await scanRoots(root, roots);
  for (const note of res.notes) process.stdout.write(`check:secrets note: ${note}\n`);
  if (res.findings.length > 0) {
    process.stderr.write(
      `check:secrets failed: ${res.findings.length} token-shaped value${res.findings.length === 1 ? '' : 's'}:\n${res.findings.map((f) => `  - ${f.where}: ${f.pattern} ${f.sample}`).join('\n')}\n` +
        'Fix: find what wrote it and stop it (a secret must never reach a log, the database or an export, ADR-0005), then rotate the credential.\n',
    );
    return 1;
  }
  process.stdout.write(`check:secrets: ${res.scanned.length} file${res.scanned.length === 1 ? '' : 's'} scanned, no token-shaped values.\n`);
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2));
