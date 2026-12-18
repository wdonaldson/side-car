// The provenance and risk benchmark (F04 T010, FR-012): what author type, agent name and rule, the accountable human and the risk tier add
// to the engine's own evaluation of 500 synthetic PRs on both platforms. The same snapshots are built twice, over the PR cache with the
// plain, file and content providers and again with `facts.provenance` and `facts.risk` as well, with the built-in pack's detectors and
// tiers; the median of the second minus the median of the first is what the feature adds. `scripts/bench-provenance.ts` prints the
// report and fails the build above `CEILING_MS`. The medians of several runs, not one, so a busy machine does not fail the build.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { CachedPullRequest, Criterion, PrKey, Principal, PullRequestDetail, ScopeRef, Ulid } from '@prdash/contracts';
import { createCriteriaEngine } from '../../criteria/index.js';
import { createContentFactProvider } from '../app/content-provider.js';
import { createFileFactProvider } from '../app/file-provider.js';
import { createPrFactProvider } from '../app/pr-provider.js';
import { createProvenanceFactProvider } from '../app/provenance-provider.js';
import { createRiskFactProvider } from '../app/risk-provider.js';

/** FR-012: the feature may add less than this to the engine's evaluation of 500 PRs. */
export const BUDGET_MS = 25;
/** The build fails above this: the budget itself. Measured on an idle laptop the feature adds about 15 ms (detectors about 5, risk rules about 10, the glob walk over the changed files), so there is 1.6 times of headroom; `npm run perf` is not in the per-PR gate, so a slow runner does not block a merge. */
export const CEILING_MS = 25;

export interface ProvenanceBenchReport {
  prs: number;
  detectors: number;
  tiers: number;
  baseMs: number;
  withFeatureMs: number;
  addedMs: number;
  agents: number;
  tiersKnown: number;
  ceilingMs: number;
  budgetMs: number;
  ok: boolean;
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PATHS = ['src/app/main.ts', 'src/lib/util.ts', 'docs/guide.md', 'package-lock.json', 'src/payments/ledger.ts', 'test/main.test.ts', 'README.md', '.github/workflows/ci.yml', 'src/auth/token.ts', 'db/migrations/001.sql'];
const BRANCHES = ['feature/x', 'claude/fix', 'codex/fix', 'users/me/y', 'dependabot/npm/z', 'main-fix'];
const LABELS = ['bug', 'ai-generated', 'agent', 'wip', 'security'];
const TRAILERS = ['Co-Authored-By: Claude <noreply@example.com>', 'Signed-off-by: A B <a@example.com>', 'Generated with Claude Code'];
const PEOPLE = [
  { platformUserId: 'U1', login: 'ann', kind: 'person' as const },
  { platformUserId: 'U2', login: 'copilot-swe-agent[bot]', kind: 'bot' as const },
  { platformUserId: 'U3', login: 'dependabot[bot]', kind: 'bot' as const },
  { platformUserId: 'U4', login: 'build-svc', kind: 'service' as const },
];

/** 500 cached PRs, deterministic, half on each platform: authors of every kind, branches, labels, trailers (a tenth not read) and 1 to 30 files. */
export function syntheticPrs(n: number): Map<PrKey, CachedPullRequest> {
  const r = rng(4004);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;
  const out = new Map<PrKey, CachedPullRequest>();
  for (let i = 0; i < n; i++) {
    const gh = i % 2 === 0;
    const sourceId = gh ? 'gh:github.com' : 'ado:dev.azure.com/contoso';
    const prKey = (gh ? `gh:github.com/acme/api#${i}` : `ado:dev.azure.com/contoso/Payments/ledger!${i}`) as PrKey;
    const files = Array.from({ length: 1 + Math.floor(r() * 30) }, (_, k) => ({ path: `${pick(PATHS)}.${k}`.replace(/\.\d+$/, k === 0 ? '' : `.${k}`), status: 'modified' as const, additions: 1, deletions: 1, revisionId: 'r1' }));
    const read = r() > 0.1;
    const detail = {
      prKey, platformId: `PR_${i}`, repo: gh ? 'acme/api' : 'Payments/ledger', number: i, state: 'open', draft: r() < 0.1, title: `Change ${i}`, body: '',
      author: pick(PEOPLE), baseRef: 'main', headRef: pick(BRANCHES), headSha: 'r1', createdAt: 1, updatedAt: 2, labels: r() < 0.3 ? [pick(LABELS)] : [],
      reviewers: [], threads: [], votes: [], checks: [], policies: [], revisions: [{ revisionId: 'r1', kind: 'head-sha', sha: 'r1', pushedAt: 1, forcePush: false }], files, workItems: [],
      ...(read ? { commitTrailers: r() < 0.3 ? [pick(TRAILERS)] : [], ...(gh ? { assignees: r() < 0.5 ? [PEOPLE[0] as (typeof PEOPLE)[0]] : [] } : {}) } : {}),
    } as unknown as PullRequestDetail;
    out.set(prKey, { detail, sourceId, scopeKey: gh ? 'gh:github.com/acme/api' : 'ado:dev.azure.com/contoso/Payments/ledger', fetchedAt: 1, staleSince: null });
  }
  return out;
}

export function builtinCriteria(): Criterion[] {
  const file = fileURLToPath(new URL('../../../../../packs/builtin.json', import.meta.url));
  return (JSON.parse(readFileSync(file, 'utf8')) as { criteria: Criterion[] }).criteria;
}

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2;
};

const PRINCIPAL: Principal = { id: '01BENCHBENCHBENCHBENCHBENC' as Ulid, kind: 'local' };
const GLOBAL: ScopeRef = { level: 'global', key: 'global' };

export async function runProvenanceBenchmark(opts: { prs?: number; runs?: number; ceilingMs?: number } = {}): Promise<ProvenanceBenchReport> {
  const { prs = 500, runs = 15, ceilingMs = CEILING_MS } = opts;
  const cache = syntheticPrs(prs);
  const store = { get: (k: PrKey): Promise<CachedPullRequest | undefined> => Promise.resolve(cache.get(k)) };
  const criteria = builtinCriteria();
  const blobs = { read: (prKey: PrKey) => Promise.resolve({ prKey, headSha: '', complete: true, files: [] }) };
  const base = [createPrFactProvider({ prs: store }), createFileFactProvider({ prs: store }), createContentFactProvider({ prs: store, blobs })];
  const feature = [
    ...base,
    createProvenanceFactProvider({ prs: store, criteria: () => Promise.resolve(criteria), now: () => 1 }),
    createRiskFactProvider({ prs: store, criteria: () => Promise.resolve(criteria), now: () => 1 }),
  ];
  const keys = [...cache.keys()];
  const engines = { base: createCriteriaEngine({ providers: base }), feature: createCriteriaEngine({ providers: feature }) };
  let agents = 0;
  let tiersKnown = 0;
  const once = async (which: 'base' | 'feature'): Promise<number> => {
    const engine = engines[which];
    let a = 0;
    let t = 0;
    const start = performance.now();
    for (const k of keys) {
      const s = await engine.buildSnapshot(k, PRINCIPAL, GLOBAL, 1);
      if (which === 'feature') {
        if (s.get('author.type') === 'agent') a++;
        if (s.get('risk.tier') !== 'unknown') t++;
      }
    }
    const ms = performance.now() - start;
    if (which === 'feature') {
      agents = a;
      tiersKnown = t;
    }
    return ms;
  };
  // Warm up both, then alternate so a drifting machine hits both alike.
  for (let i = 0; i < 3; i++) {
    await once('base');
    await once('feature');
  }
  const baseRuns: number[] = [];
  const featureRuns: number[] = [];
  for (let i = 0; i < runs; i++) {
    baseRuns.push(await once('base'));
    featureRuns.push(await once('feature'));
  }
  const baseMs = median(baseRuns);
  const withFeatureMs = median(featureRuns);
  const addedMs = Math.max(0, withFeatureMs - baseMs);
  const r2 = (x: number): number => Number(x.toFixed(2));
  return {
    prs,
    detectors: criteria.filter((c) => c.kind === 'agent-detector').length,
    tiers: criteria.filter((c) => c.kind === 'risk-tier').length,
    baseMs: r2(baseMs),
    withFeatureMs: r2(withFeatureMs),
    addedMs: r2(addedMs),
    agents,
    tiersKnown,
    ceilingMs,
    budgetMs: BUDGET_MS,
    ok: addedMs <= ceilingMs,
  };
}
