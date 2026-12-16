import { lstatSync, readdirSync, realpathSync, rmSync, rmdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { checkRoot, realChildren } from './cleanup.js';

/**
 * A disk quota for a folder the app owns (ADR-0009): worktrees (folders, oldest idle first), logs (files, oldest first,
 * the newest of each process always kept) and run folders (`<day>/<runId>`, oldest first). The same kinds can be trimmed
 * by age. Removal is confined to the configured root (its children, or for run folders its grandchildren), never follows
 * a symlink, and leaves alone what is in use and what is under an hour old.
 */
export type ItemKind = 'folders' | 'files' | 'runs';

export interface QuotaDeps {
  root: string;
  maxBytes: number;
  now: () => number;
  /** `folders`: each direct child folder is one item (a worktree). `files`: each direct child file is one item (a log). `runs`: each `<day>/<runId>` folder is one item. */
  kind: ItemKind;
  /** Paths that must not be removed now (a worktree a running job uses). */
  inUse?: () => readonly string[];
  /** Folders younger than this are not removed. Default one hour. Ignored for files, where the newest of each process is kept instead. */
  minAgeMs?: number;
  homeDir?: string;
}

export interface QuotaResult {
  root: string;
  before: number;
  after: number;
  removed: { name: string; bytes: number }[];
  /** What was over the limit and could not go: in use, too new, or the newest log. */
  kept: { name: string }[];
  stillOver: boolean;
}

/** Bytes under a path, links counted as themselves and never followed. */
export function dirSize(path: string): number {
  const st = lstatSync(path, { throwIfNoEntry: false });
  if (!st) return 0;
  if (!st.isDirectory() || st.isSymbolicLink()) return st.size;
  let total = 0;
  for (const name of readdirSync(path)) total += dirSize(join(path, name));
  return total;
}

interface Item { name: string; path: string; bytes: number; mtimeMs: number }

function realFiles(root: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(root)) {
    const path = join(root, name);
    const st = lstatSync(path, { throwIfNoEntry: false });
    if (st?.isFile() === true && !st.isSymbolicLink()) out.push(path);
  }
  return out;
}

/** The things a root holds, by kind. `runs` looks one level further down, into each real day folder. Links are never entered. */
function itemPaths(real: string, kind: ItemKind): string[] {
  if (kind === 'folders') return realChildren(real);
  if (kind === 'files') return realFiles(real);
  return realChildren(real).flatMap((day) => realChildren(day));
}

interface Scan { root: string; real: string; items: Item[]; busy: Set<string> }

/** Checks the root, then lists what is in it. Undefined when there is nothing there yet. */
function scan(deps: { root: string; kind: ItemKind; inUse?: () => readonly string[]; homeDir?: string }): Scan | { root: string } {
  const root = checkRoot(deps.root, deps.homeDir ?? homedir());
  let real: string;
  try {
    real = realpathSync(root);
  } catch {
    return { root };
  }
  const items: Item[] = itemPaths(real, deps.kind).map((path) => ({
    name: path.slice(real.length + 1).split(sep).join('/'),
    path,
    bytes: dirSize(path),
    mtimeMs: lstatSync(path).mtimeMs,
  }));
  const busy = new Set((deps.inUse?.() ?? []).flatMap((p) => [resolve(p), join(real, p.slice(root.length + 1))]));
  return { root, real, items, busy };
}

const processOf = (name: string): string => name.split('.')[0] ?? name;

/** Per process, the most recently written log: what is read when something has gone wrong, so it is never removed. */
function newestOfEachProcess(items: readonly Item[]): Map<string, Item> {
  const newest = new Map<string, Item>();
  for (const i of items) {
    const top = newest.get(processOf(i.name));
    if (top === undefined || i.mtimeMs > top.mtimeMs) newest.set(processOf(i.name), i);
  }
  return newest;
}

/** A day folder left empty by a removal goes too (only when it is empty: `rmdir` refuses otherwise). */
function tidyDayFolders(removedPaths: readonly string[]): void {
  for (const day of new Set(removedPaths.map((p) => dirname(p)))) {
    try {
      rmdirSync(day);
    } catch {
      /* not empty, or already gone */
    }
  }
}

export async function enforceQuota(deps: QuotaDeps): Promise<QuotaResult> {
  const scanned = scan(deps);
  if (!('items' in scanned)) return { root: scanned.root, before: 0, after: 0, removed: [], kept: [], stillOver: false }; // nothing there yet
  const { root, items, busy } = scanned;
  const before = items.reduce((n, i) => n + i.bytes, 0);
  let total = before;

  // What may never go: in use, too new (folders), or the newest file of each process (logs).
  const newest = deps.kind === 'files' ? newestOfEachProcess(items) : new Map<string, Item>();
  const protectedItem = (i: Item): boolean =>
    busy.has(i.path) || (deps.kind === 'files' ? newest.get(processOf(i.name)) === i : deps.now() - i.mtimeMs < (deps.minAgeMs ?? 3_600_000));

  const removed: QuotaResult['removed'] = [];
  const removedPaths: string[] = [];
  for (const i of [...items].sort((a, b) => a.mtimeMs - b.mtimeMs)) {
    if (total <= deps.maxBytes) break;
    if (protectedItem(i)) continue;
    rmSync(i.path, { recursive: true, force: true });
    removed.push({ name: i.name, bytes: i.bytes });
    removedPaths.push(i.path);
    total -= i.bytes;
  }
  if (deps.kind === 'runs') tidyDayFolders(removedPaths);
  const gone = new Set(removed.map((r) => r.name));
  const kept = total > deps.maxBytes ? items.filter((i) => !gone.has(i.name)).map((i) => ({ name: i.name })) : [];
  return { root, before, after: total, removed, kept, stillOver: total > deps.maxBytes };
}

export interface AgeDeps {
  root: string;
  /** Items last written longer ago than this go. */
  maxAgeMs: number;
  now: () => number;
  kind: ItemKind;
  /** Paths that must not be removed now. */
  inUse?: () => readonly string[];
  homeDir?: string;
}

export interface AgeResult { root: string; removed: { name: string; bytes: number }[] }

/**
 * Trims by age (ADR-0009: logs 7 days, run folders 30): whatever the total size, an item last written longer ago than
 * `maxAgeMs` goes. The newest log of each process stays however old it is, and so does anything in use.
 */
export async function enforceAge(deps: AgeDeps): Promise<AgeResult> {
  const scanned = scan(deps);
  if (!('items' in scanned)) return { root: scanned.root, removed: [] };
  const { root, items, busy } = scanned;
  const newest = deps.kind === 'files' ? newestOfEachProcess(items) : new Map<string, Item>();
  const removed: AgeResult['removed'] = [];
  const removedPaths: string[] = [];
  for (const i of [...items].sort((a, b) => a.mtimeMs - b.mtimeMs)) {
    if (deps.now() - i.mtimeMs <= deps.maxAgeMs || busy.has(i.path) || newest.get(processOf(i.name)) === i) continue;
    rmSync(i.path, { recursive: true, force: true });
    removed.push({ name: i.name, bytes: i.bytes });
    removedPaths.push(i.path);
  }
  if (deps.kind === 'runs') tidyDayFolders(removedPaths);
  return { root, removed };
}

const GB = 1024 ** 3;
const MB = 1024 ** 2;
export function formatBytes(n: number): string {
  if (n >= GB) return `${(n / GB).toFixed(1)} GB`;
  if (n >= MB) return `${Math.round(n / MB)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

/** The Activity entry's words: what was over, what went, what is left. */
export function describeTrim(what: string, maxBytes: number, r: QuotaResult): string {
  const are = what.endsWith('s') ? 'were' : 'was';
  const items = (n: number): string => `${n} ${n === 1 ? 'item' : 'items'}`;
  const head = `${what} ${are} over their ${formatBytes(maxBytes)} limit (${formatBytes(r.before)})`;
  if (r.removed.length === 0) return `${what} are over their ${formatBytes(maxBytes)} limit (${formatBytes(r.before)}) and nothing more can be removed yet: ${items(r.kept.length)} ${r.kept.length === 1 ? 'is' : 'are'} in use or too new. Raise the limit in Settings or free space.`;
  const freed = r.removed.reduce((n, x) => n + x.bytes, 0);
  const tail = r.stillOver ? ` Still over at ${formatBytes(r.after)}: ${items(r.kept.length)} in use or too new.` : ` Now ${formatBytes(r.after)}.`;
  return `${head}: removed ${r.removed.length} oldest idle ${r.removed.length === 1 ? 'item' : 'items'}, freeing ${formatBytes(freed)}.${tail}`;
}

/** The Activity entry's words for an age trim: what was older than the limit, how much went. */
export function describeAgeTrim(what: string, days: number, removed: readonly { name: string; bytes: number }[]): string {
  const freed = removed.reduce((n, x) => n + x.bytes, 0);
  return `${what} older than ${days} ${days === 1 ? 'day' : 'days'} were removed: ${removed.length} ${removed.length === 1 ? 'item' : 'items'}, freeing ${formatBytes(freed)}.`;
}
