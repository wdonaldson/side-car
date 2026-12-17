import type { ScopeNodeDto, ScopeNodeRow, SourceAccess } from '@prdash/contracts';

/**
 * A connector's `parent` is the parent's platform id; a stored node names its parent by natural key. This does that translation,
 * and gives a top-level node the level its platform calls it (`org` on GitHub, `project` on Azure DevOps: the contract has only
 * org and repo, and the settings tree treats both as the org level).
 */
export function toNodeRows(sourceId: string, nodes: readonly ScopeNodeDto[], seenAt: number, topLevel: 'org' | 'project'): ScopeNodeRow[] {
  const keyOf = new Map(nodes.map((n) => [n.platformId, n.naturalKey]));
  const rows: ScopeNodeRow[] = [];
  const seen = new Set<string>();
  for (const n of nodes) {
    if (seen.has(n.naturalKey)) continue; // a repo reached two ways is one node
    seen.add(n.naturalKey);
    rows.push({
      naturalKey: n.naturalKey, sourceId, level: n.level === 'repo' ? 'repo' : topLevel, parent: n.parent === undefined ? null : (keyOf.get(n.parent) ?? null),
      platformId: n.platformId, name: n.name, defaultBranch: null, archived: false, seenAt, access: n.access ?? 'ok',
    });
  }
  return rows;
}

/**
 * The state of the source as a whole from its top-level nodes: `ok` when any is readable (or there are none to judge), else
 * what stopped them all. A credential that is refused everywhere is a source the user has to fix, and the panel says so.
 */
export function sourceAccessOf(topLevel: readonly Pick<ScopeNodeRow, 'access'>[]): SourceAccess {
  if (topLevel.length === 0 || topLevel.some((n) => n.access === 'ok')) return 'ok';
  return topLevel.every((n) => n.access === 'sso-required') ? 'sso-required' : 'no-access';
}

/**
 * A node the platform now reports under a key that a different, stored node holds (two repositories swapped names, or one took
 * the name another just left). The store refuses to move a node onto a held key; this finds the case first so the user gets a
 * reason and the stored tree stays as it was. A node that is new under that key (a repository deleted and created again) is not a clash.
 */
export function findKeyClash(stored: readonly ScopeNodeRow[], found: readonly ScopeNodeRow[]): { was: ScopeNodeRow; moving: ScopeNodeRow; holder: ScopeNodeRow } | undefined {
  const byId = new Map(stored.map((n) => [n.platformId, n]));
  const byKey = new Map(stored.map((n) => [n.naturalKey, n]));
  for (const n of found) {
    const was = byId.get(n.platformId);
    if (was === undefined || was.naturalKey === n.naturalKey) continue;
    const holder = byKey.get(n.naturalKey);
    if (holder !== undefined) return { was, moving: n, holder };
  }
  return undefined;
}
