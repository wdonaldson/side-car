// Synthetic PRs for the criteria benchmark (F17 T007): deterministic, across both platforms, with every catalogued fact filled
// from its type (a tenth of them left unknown, as in real data) and a changed-file list of 1 to 40 files. No real names or code.

import type { FactDefinition, FactSnapshot, PrKey, Principal, ScopeRef, Ulid } from '@prdash/contracts';

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const KINDS = ['source', 'test', 'docs', 'lockfile', 'config', 'generated', 'other'];
const PATHS = ['src/app/main.ts', 'src/lib/util.ts', 'docs/guide.md', 'package-lock.json', 'infra/deploy.yml', 'test/main.test.ts', 'README.md'];
const WORDS = ['bug', 'feature', 'docs', 'do-not-merge', 'wip', 'security', 'release'];
const PRINCIPAL: Principal = { id: '01BENCHBENCHBENCHBENCHBENC' as Ulid, kind: 'local' };
const SCOPE: ScopeRef = { level: 'global', key: 'global' };

function valueFor(def: FactDefinition, r: () => number): unknown {
  switch (def.type) {
    case 'bool': return r() < 0.5;
    case 'int': return Math.floor(r() * 400);
    case 'duration': return Math.floor(r() * 10 * 24 * 3_600_000);
    case 'ratio': return Number((r() * 3).toFixed(2));
    case 'enum': return def.enumValues?.[Math.floor(r() * (def.enumValues?.length ?? 1))] ?? 'unknown';
    case 'string': return `value-${Math.floor(r() * 50)}`;
    case 'string[]': return WORDS.filter(() => r() < 0.3);
    case 'ref': return `user-${Math.floor(r() * 30)}`;
    case 'ref[]': return Array.from({ length: Math.floor(r() * 4) }, () => `user-${Math.floor(r() * 30)}`);
    case 'file-list': return [];
  }
}

function files(r: () => number): Record<string, unknown>[] {
  return Array.from({ length: 1 + Math.floor(r() * 40) }, () => {
    const kind = KINDS[Math.floor(r() * KINDS.length)] as string;
    return { 'file.path': PATHS[Math.floor(r() * PATHS.length)] as string, 'file.kind': kind, 'file.generated': kind === 'generated', 'file.linesChanged': Math.floor(r() * 200), 'file.status': r() < 0.7 ? 'modified' : 'added' };
  });
}

export function syntheticSnapshots(count: number, catalogue: readonly FactDefinition[], seed = 20261217): FactSnapshot[] {
  const r = rng(seed);
  const out: FactSnapshot[] = [];
  for (let i = 0; i < count; i++) {
    const platform = i % 2 === 0 ? 'github' : 'ado';
    const values = new Map<string, unknown>();
    for (const def of catalogue) {
      if (def.perFile === true || !def.platforms.includes(platform)) continue;
      if (def.type === 'file-list') continue;
      values.set(def.id, r() < 0.1 ? 'unknown' : valueFor(def, r));
    }
    values.set('platform', platform);
    values.set('files', files(r));
    out.push({ prKey: `${platform === 'github' ? 'gh' : 'ado'}:bench/repo-${i % 20}#${i}` as PrKey, principal: PRINCIPAL, scope: SCOPE, now: 1_800_000_000_000, get: (id) => (values.has(id) ? values.get(id) : 'unknown') });
  }
  return out;
}
