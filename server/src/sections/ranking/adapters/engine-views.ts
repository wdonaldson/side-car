// The queue's views through the criteria engine (F17 T015, plan D6). A view is an enabled criterion of kind `view`; this compiles
// each once, and for a PR builds one snapshot from the queue bridge's facts and asks every view. The verdict of a view is what
// selects its rows and what counts them, so the number beside a view is the length of its list by construction.

import type { CompiledCriterion, Criterion, FactSnapshot, Principal, ScopeRef, Tri } from '@prdash/contracts';
import { FACT_CATALOGUE, createCriteriaEngine, loadBuiltinPack, type Engine } from '../../criteria/index.js';
import { BUILTIN_HINTS, GROUPS, viewIdOf, type ViewRecord, type ViewSet, type ViewSpec } from '../domain/views.js';
import { BRIDGE_FACTS, queueFacts } from './queue-facts.js';

const GLOBAL_SCOPE: ScopeRef = { level: 'global', key: 'global' } as ScopeRef;
const SECTION_ORDER = ['my-queue', 'attention', 'sources'];
/** What the queue can answer: the bridge's facts, and the one the fast-path criteria define. A view that reads anything else judges no PR. */
export const QUEUE_FACTS: ReadonlySet<string> = new Set([...BRIDGE_FACTS, 'risk.tier', 'fastPath.eligible']);
const AVAILABLE = QUEUE_FACTS;
const LABEL = new Map(FACT_CATALOGUE.map((f) => [f.id, f.label.toLowerCase()]));

const TIER_RANK: Readonly<Record<string, number>> = { low: 1, medium: 2, high: 3 };

/**
 * The risk tier the enabled `risk-tier` criteria give a PR (a fact they define, below the fast path's). The highest tier whose
 * criterion holds; but while a higher tier's criterion could not be judged, the tier is unknown, because that tier might be the true
 * one. No criterion holding, or none enabled, is unknown too, never a default of low.
 */
export function resolveTier(results: readonly { tier: string; result: Tri }[]): string {
  const held = results.filter((r) => r.result === true).map((r) => r.tier);
  const top = held.reduce((a, t) => ((TIER_RANK[t] ?? 0) > (TIER_RANK[a] ?? 0) ? t : a), '');
  if (top === '') return 'unknown';
  return results.some((r) => r.result === 'unknown' && (TIER_RANK[r.tier] ?? 0) > (TIER_RANK[top] ?? 0)) ? 'unknown' : top;
}

const sectionOf = (c: Criterion): string => (typeof c.then?.['section'] === 'string' ? c.then['section'] : '');
const orderOf = (c: Criterion): number => (typeof c.then?.['order'] === 'number' ? c.then['order'] : Number.MAX_SAFE_INTEGER);

/** The criteria in force at a repository that has an override of its own (or below which one is stored), by the repository's scope key. A repository not in it reads the criteria in force at Global. */
export type CriteriaByRepo = ReadonlyMap<string, readonly Criterion[]>;

/** The scope key of a PR's repository: its key without the number (`gh:github.com/acme/api#12` is `gh:github.com/acme/api`). Undefined for a key that is not a PR key. */
export const repoKeyOf = (prKey: string): string | undefined => /^(.+)[#!]\d+$/.exec(prKey)?.[1];

export interface ViewSetFactoryDeps {
  engine: Pick<Engine, 'compile'>;
  now: () => number;
  scope?: ScopeRef;
  /** Told what each view criterion found on a read, for the reader: the criteria section keeps when a criterion last matched. Failing never fails the read. */
  observe?: (who: Principal, results: readonly { criterionId: string; version: number; matched: boolean }[]) => void;
}

/**
 * What the queue's facts and the criteria that define derived facts give a PR: one snapshot per record. The risk-tier criteria define
 * `risk.tier` (stratum 2) and the fast-path criteria `fastPath.eligible` (stratum 3), which the Low-risk fast path view reads: they are
 * decided first, the tier before the fast path, and the fact is any of them true, else unknown if any could not judge, else false. A PR is
 * on the fast path only if a criterion says so. The views and the criteria editor's preview both read through this, so they cannot disagree.
 */
export function createSnapshotFactory(deps: ViewSetFactoryDeps): {
  compileOnce: (c: Criterion, at?: ScopeRef) => CompiledCriterion | undefined;
  snapshots: (who: Principal, criteria: readonly Criterion[], byRepo?: CriteriaByRepo, at?: ScopeRef) => (record: ViewRecord) => FactSnapshot;
} {
  const globalScope = deps.scope ?? GLOBAL_SCOPE;
  const compiled = new Map<string, CompiledCriterion | null>();
  // The tier of a PR's file list, kept while the list is (the cache queue keeps it between reads) and the tier criteria are as they were.
  const tierKept = new WeakMap<readonly object[], Map<string, string>>();
  const compileOnce = (c: Criterion, at: ScopeRef = globalScope): CompiledCriterion | undefined => {
    const key = `${at.level}:${at.key}:${c.id}@${String(c.version)}:${JSON.stringify(c.params ?? null)}:${JSON.stringify(c.when)}`;
    if (!compiled.has(key)) {
      try {
        compiled.set(key, deps.engine.compile(c, at, { supplied: QUEUE_FACTS }));
      } catch {
        compiled.set(key, null);
      }
    }
    return compiled.get(key) ?? undefined;
  };
  const build = (who: Principal, criteria: readonly Criterion[], scope: ScopeRef): ((record: ViewRecord) => FactSnapshot) => {
    const fast = criteria
      .filter((c) => c.kind === 'fast-path' && c.enabled)
      .flatMap((c) => {
        const criterion = compileOnce(c, scope);
        return criterion === undefined ? [] : [criterion];
      });
    const tiers = criteria
      .filter((c) => c.kind === 'risk-tier' && c.enabled && typeof c.then?.['tier'] === 'string')
      .flatMap((c) => {
        const criterion = compileOnce(c, scope);
        return criterion === undefined ? [] : [{ tier: String(c.then?.['tier']), criterion, key: `${c.id}@${String(c.version)}:${JSON.stringify(c.params ?? null)}:${JSON.stringify(c.when)}` }];
      });
    // Only a tier that reads nothing but the file list and what the paths give can be kept by the list.
    const keepable = tiers.every((t) => [...t.criterion.factsUsed].every((f) => f === 'files' || f.startsWith('file.') || f.startsWith('content.')));
    const tierKey = tiers.map((t) => t.key).join('|');
    return (record) => {
      const facts = new Map(queueFacts(record));
      const base: FactSnapshot = { prKey: record.prKey as FactSnapshot['prKey'], principal: who, scope, now: deps.now(), get: (id) => (facts.has(id) ? facts.get(id) : 'unknown') };
      const list = keepable ? record.files : undefined;
      let tier = list === undefined ? undefined : tierKept.get(list)?.get(tierKey);
      if (tier === undefined) {
        tier = resolveTier(tiers.map((t) => ({ tier: t.tier, result: t.criterion.eval(base) })));
        if (list !== undefined) tierKept.set(list, (tierKept.get(list) ?? new Map<string, string>()).set(tierKey, tier));
      }
      facts.set('risk.tier', tier);
      const verdicts = fast.map((f) => f.eval(base));
      facts.set('fastPath.eligible', verdicts.includes(true) ? true : verdicts.includes('unknown') ? 'unknown' : false);
      return base;
    };
  };
  /** One snapshot per record. A PR from a repository with its own criteria is judged by them (its repo is the scope), so an override of the fast path's paths moves that repository's PRs only. */
  const snapshots = (who: Principal, criteria: readonly Criterion[], byRepo?: CriteriaByRepo, at: ScopeRef = globalScope): ((record: ViewRecord) => FactSnapshot) => {
    const global = build(who, criteria, at);
    if (byRepo === undefined || byRepo.size === 0) return global;
    const kept = new Map<string, (record: ViewRecord) => FactSnapshot>();
    return (record) => {
      const key = repoKeyOf(record.prKey);
      const own = key === undefined ? undefined : byRepo.get(key);
      if (key === undefined || own === undefined) return global(record);
      let one = kept.get(key);
      if (one === undefined) {
        one = build(who, own, { level: 'repo', key } as ScopeRef);
        kept.set(key, one);
      }
      return one(record);
    };
  };
  return { compileOnce, snapshots };
}

/**
 * Builds the view set of a reader from the `view` criteria in force for them. What compiling a criterion cost is kept by its id,
 * version and overlay, so a read pays only for a criterion that changed. One that does not compile is left out, not fatal: the
 * criteria editor and its validator say why; the queue keeps showing the views that work.
 */
export function createViewSetFactory(deps: ViewSetFactoryDeps): (who: Principal, criteria: readonly Criterion[], byRepo?: CriteriaByRepo) => ViewSet {
  const { compileOnce, snapshots } = createSnapshotFactory(deps);

  return (who, criteria, byRepo) => {
    const chosen = criteria
      .filter((c) => c.kind === 'view' && c.enabled)
      .sort((a, b) => {
        const sa = SECTION_ORDER.indexOf(sectionOf(a));
        const sb = SECTION_ORDER.indexOf(sectionOf(b));
        return (sa < 0 ? SECTION_ORDER.length : sa) - (sb < 0 ? SECTION_ORDER.length : sb) || orderOf(a) - orderOf(b) || a.id.localeCompare(b.id);
      })
      .flatMap((c) => {
        const criterion = compileOnce(c);
        return criterion === undefined ? [] : [{ c, criterion }];
      });
    const snapshotOf = snapshots(who, criteria, byRepo);
    // A view the repository's own criteria change (turned off, or a parameter overridden) is judged as they say, for that repository's PRs.
    const ownViews = new Map<string, Map<string, CompiledCriterion | 'off'>>();
    const viewAt = (repo: string, c: Criterion, fallback: CompiledCriterion): CompiledCriterion | 'off' => {
      let mine = ownViews.get(repo);
      if (mine === undefined) {
        mine = new Map();
        ownViews.set(repo, mine);
      }
      let found = mine.get(c.id);
      if (found === undefined) {
        const own = byRepo?.get(repo)?.find((x) => x.id === c.id);
        found = own === undefined || (own.version === c.version && own.enabled === c.enabled) ? fallback : !own.enabled ? 'off' : (compileOnce(own, { level: 'repo', key: repo } as ScopeRef) ?? fallback);
        mine.set(c.id, found);
      }
      return found;
    };
    const views: ViewSpec[] = chosen.map(({ c, criterion }) => {
      const id = viewIdOf(c.id);
      const words = BUILTIN_HINTS[id];
      // A view over a fact the queue does not have yet (a custom one, or a built-in the user edited) judges nothing: it says so and which, so an empty list is explained.
      const missing = [...criterion.factsUsed].filter((f) => !AVAILABLE.has(f)).map((f) => LABEL.get(f) ?? f);
      const why = missing.length === 0 ? words?.why : `it reads ${missing.join(' and ')}, which the queue does not have yet`;
      return {
        id,
        criterionId: c.id,
        version: c.version,
        label: c.label,
        group: GROUPS[sectionOf(c)] ?? 'My queue',
        hint: words?.hint ?? c.description ?? c.label,
        ...(why === undefined ? {} : { why }),
      };
    });
    return {
      views,
      ...(deps.observe === undefined ? {} : { observe: (results: readonly { criterionId: string; version: number; matched: boolean }[]) => deps.observe?.(who, results) }),
      verdicts: (record: ViewRecord): ReadonlyMap<string, Tri> => {
        const snapshot = snapshotOf(record);
        const repo = byRepo === undefined ? undefined : repoKeyOf(record.prKey);
        return new Map(
          chosen.map(({ c, criterion }) => {
            const at = repo === undefined || !byRepo?.has(repo) ? criterion : viewAt(repo, c, criterion);
            return [viewIdOf(c.id), at === 'off' ? false : at.eval(snapshot)] as const;
          }),
        );
      },
    };
  };
}

let builtin: ViewSet | undefined;
/** The built-in views over the built-in pack, with the clock of the process: what a read with no settings service (a test, the dev fixture) shows. */
export function builtinViewSet(now: () => number = Date.now): ViewSet {
  if (builtin === undefined) {
    const make = createViewSetFactory({ engine: createCriteriaEngine(), now });
    builtin = make({ id: 'builtin' as Principal['id'], kind: 'local' }, loadBuiltinPack().criteria);
  }
  return builtin;
}
