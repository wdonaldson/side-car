import { lstatSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { checkRoot, realChildren } from './cleanup.js';

/**
 * A disk quota for a folder the app owns (ADR-0009): worktrees (folders, oldest idle first) and logs (files, oldest first,
 * the newest of each process always kept). Removal is confined to direct children of the configured root, never follows a
 * symlink, and leaves alone what is in use and what is under an hour old.
 */
export interface QuotaDeps {
  root: string;
  maxBytes: number;
  now: () => number;
  /** `folders`: each direct child folder is one item (a worktree). `files`: each direct child file is one item (a log). */
  kind: 'folders' | 'files';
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

export async function enforceQuota(deps: QuotaDeps): Promise<QuotaResult> {
  const root = checkRoot(deps.root, deps.homeDir ?? homedir());
  let real: string;
  try {
    real = realpathSync(root);
  } catch {
    return { root, before: 0, after: 0, removed: [], kept: [], stillOver: false }; // nothing there yet
  }
  const paths = deps.kind === 'folders' ? realChildren(real) : realFiles(real);
  const items: Item[] = paths.map((path) => {
    const st = lstatSync(path);
    return { name: path.slice(real.length + 1), path, bytes: dirSize(path), mtimeMs: st.mtimeMs };
  });
  const before = items.reduce((n, i) => n + i.bytes, 0);
  let total = before;
  const busy = new Set((deps.inUse?.() ?? []).flatMap((p) => [resolve(p), join(real, p.slice(root.length + 1))]));

  // What may never go: in use, too new (folders), or the newest file of each process (logs).
  const newestOfGroup = new Map<string, Item>();
  if (deps.kind === 'files') {
    for (const i of items) {
      const group = i.name.split('.')[0] ?? i.name;
      const top = newestOfGroup.get(group);
      if (top === undefined || i.mtimeMs > top.mtimeMs) newestOfGroup.set(group, i);
    }
  }
  const protectedItem = (i: Item): boolean =>
    busy.has(i.path) ||
    (deps.kind === 'folders' ? deps.now() - i.mtimeMs < (deps.minAgeMs ?? 3_600_000) : newestOfGroup.get(i.name.split('.')[0] ?? i.name) === i);

  const removed: QuotaResult['removed'] = [];
  for (const i of [...items].sort((a, b) => a.mtimeMs - b.mtimeMs)) {
    if (total <= deps.maxBytes) break;
    if (protectedItem(i)) continue;
    rmSync(i.path, { recursive: true, force: true });
    removed.push({ name: i.name, bytes: i.bytes });
    total -= i.bytes;
  }
  const gone = new Set(removed.map((r) => r.name));
  const kept = total > deps.maxBytes ? items.filter((i) => !gone.has(i.name)).map((i) => ({ name: i.name })) : [];
  return { root, before, after: total, removed, kept, stillOver: total > deps.maxBytes };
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
