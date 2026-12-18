// The criteria service (ADR-0014, F17 T010): every change to a criterion goes through here, so every change is validated,
// versioned, recorded and announced the same way. A change is one unit of work: the setting row, the history row, the Activity
// entry and the `criteria.changed` event commit together or not at all (AC-F17-1.1, AC-F17-1.3, AC-F17-3.2).
//
//   save      validate (catalogue, operators, strata, the floors that refuse an ai fact or a write), refuse a locked criterion,
//             check the override rule below Global and the 200-per-scope limit, refuse a stale starting version, give the new
//             version (the service owns it, never the client), write.
//   restore   a new latest version holding an old one's value (the old rows are untouched), validated again against today's catalogue.
//   copy      a new custom criterion from an existing one.
//   disable   an override that turns a criterion off, or a custom one turned off in place.
//   delete    a custom criterion goes from the queue; its history stays. A built-in can only be disabled or reset.
//   reset     remove this scope's override, so the scope above shows through.
// Reads go through the settings resolver only. Nothing here can post, approve or merge: a criterion's `then` is closed by the validator.

import type { Criterion, CriterionAction, CriterionVersionRow, Ids, Principal, ScopeRef, SettingsResolver, TxHandles, UnitOfWork, ValidationIssue, Clock } from '@prdash/contracts';
import type { ActivityRow, ActivityStore, CriteriaHistoryStore, SettingsStore } from '@prdash/contracts';
import { LIMITS } from '../domain/schema.js';
import type { Engine } from '../domain/engine.js';
import type { BuiltinPack } from './builtin.js';
import { CRITERIA_KEY, overrideProblems, resolveCriteria, type ResolvedCriterion } from './settings.js';

type Sync<S> = { [K in keyof S]: S[K] extends (...args: infer A) => Promise<infer R> ? (...args: A) => R : S[K] };

/** What a change tells the Activity log and the event log. */
export interface CriteriaChange {
  who: Principal;
  scope: ScopeRef;
  criterionId: string;
  action: CriterionAction;
  fromVersion: number;
  toVersion: number;
  at: number;
}

/** Runs inside the unit of work. The composition root passes `activityAndEvent`'s result, or another when it needs to. */
export type ChangeRecorder = (tx: TxHandles, change: CriteriaChange) => void;

export interface RepositoryNames {
  settings: string;
  history: string;
  activity: string;
  events: string;
}
export const DEFAULT_REPOSITORIES: RepositoryNames = { settings: 'settings', history: 'criteria-history', activity: 'activity', events: 'event-log' };

/** One `criteria` Activity entry and one `criteria.changed` event per change, appended through the unit of work's handles. */
export function activityAndEvent(deps: { ids: Ids; names?: RepositoryNames }): ChangeRecorder {
  const names = deps.names ?? DEFAULT_REPOSITORIES;
  return (tx, c) => {
    const verb = { save: 'Saved', restore: 'Restored', import: 'Imported', reset: 'Reset', delete: 'Deleted', disable: 'Turned off' }[c.action];
    const row: ActivityRow = {
      id: deps.ids.ulid(), ownerId: c.who.id, kind: 'criteria', at: c.at, subject: c.scope.key,
      summary: `${verb} ${c.criterionId} at ${c.scope.level === 'global' ? 'Global' : c.scope.key} (version ${c.fromVersion} to ${c.toVersion})`,
      why: null, actionId: null, runId: null, costMicros: null, durationMs: null, correlation: '{}',
      data: JSON.stringify({ kind: 'criteria', criterionId: c.criterionId, fromVersion: c.fromVersion, toVersion: c.toVersion, scope: c.scope.key }),
    };
    tx.repo<Sync<ActivityStore>>(names.activity).append(row);
    tx.repo<{ append(events: unknown[]): unknown }>(names.events).append([
      { sourceId: 'criteria', eventKey: `criteria.changed:${c.scope.key}:${c.criterionId}:${c.toVersion}:${c.action}`, kind: 'criteria.changed', backfill: false, payload: {} },
    ]);
  };
}

export type Refusal =
  | { ok: false; reason: 'invalid'; issues: ValidationIssue[] }
  | { ok: false; reason: 'stale'; latest: number }
  | { ok: false; reason: 'locked' | 'not-found' | 'not-allowed' | 'limit' | 'nothing-to-do'; message: string };

export type Saved = { ok: true; criterion: Criterion; version: number } | Refusal;

export interface CriteriaServiceDeps {
  unitOfWork: UnitOfWork;
  resolver: SettingsResolver;
  engine: Pick<Engine, 'validate'>;
  builtin: BuiltinPack;
  clock: Pick<Clock, 'now'>;
  ids: Ids;
  record: ChangeRecorder;
  names?: RepositoryNames;
  /** Called after a change committed (not after one that was refused): whoever kept what the criteria were can let it go. */
  onChange?: () => void;
}

export interface CriteriaService {
  list(scope: ScopeRef, who: Principal): Promise<(ResolvedCriterion & { locked: boolean })[]>;
  save(args: { criterion: Criterion; scope: ScopeRef; fromVersion: number }, who: Principal): Promise<Saved>;
  restore(args: { criterionId: string; scope: ScopeRef; toVersion: number; fromVersion: number }, who: Principal): Promise<Saved>;
  copy(args: { criterionId: string; scope: ScopeRef; label: string }, who: Principal): Promise<Saved>;
  disable(args: { criterionId: string; scope: ScopeRef; fromVersion: number }, who: Principal): Promise<Saved>;
  delete(args: { criterionId: string; scope: ScopeRef }, who: Principal): Promise<{ ok: true } | Refusal>;
  reset(args: { criterionId: string; scope: ScopeRef }, who: Principal): Promise<{ ok: true } | Refusal>;
  versions(criterionId: string, scope: ScopeRef, who: Principal): Promise<CriterionVersionRow[]>;
  /** Records what an evaluation found: whether each criterion matched a PR. Only a criterion that was judged over PRs is named; one that could not be judged is left out. */
  observe(args: { scope: ScopeRef; results: readonly { criterionId: string; version: number; matched: boolean }[] }, who: Principal): Promise<void>;
  /** The criteria that have matched nothing for `QUIET_DAYS` days, each with the time it last matched (or was first judged). Unknown when never judged: not listed. */
  quiet(scope: ScopeRef, who: Principal): Promise<ReadonlyMap<string, number>>;
  /** Every criterion stored below Global, and the scope that stores it: what the panel shows as "overridden at", and the count the Settings tree shows beside a scope. */
  overrides(who: Principal): Promise<{ criterionId: string; scope: ScopeRef }[]>;
}

/** How long a criterion may match nothing before the editor says so (spec edge case, F17). */
export const QUIET_DAYS = 30;
/** A criterion's state is written at most this often while it stays the same, so reading the queue does not write every time. */
const SEEN_EVERY_MS = 3_600_000;

const slug = (label: string): string => label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'copy';
const isLocked = (c: Criterion | undefined): boolean => c?.then?.['locked'] === true;

export function createCriteriaService(deps: CriteriaServiceDeps): CriteriaService {
  const names = deps.names ?? DEFAULT_REPOSITORIES;
  const defaults = new Map(deps.builtin.criteria.map((c) => [c.id, c]));
  const lastMark = new Map<string, { at: number; matched: boolean; version: number }>();
  const resolveAt = (scope: ScopeRef, who: Principal): Promise<ResolvedCriterion[]> => resolveCriteria({ resolver: deps.resolver, validate: (c) => deps.engine.validate(c) }, scope, who);

  /** The criterion a scope would override: the Global (or built-in) item, the thing `overrideProblems` compares with. */
  const baseOf = async (id: string, scope: ScopeRef, who: Principal): Promise<Criterion | undefined> => {
    if (scope.level === 'global') return undefined;
    const layers = await deps.resolver.explain(CRITERIA_KEY, scope, who);
    const global = layers.find((l) => l.from !== 'default' && l.from.level === 'global' && (l.value as Criterion).id === id);
    return (global?.value as Criterion | undefined) ?? defaults.get(id);
  };

  /** Writes one change inside one unit of work. `put` is the item to store, or null to remove this scope's override. */
  async function commit(args: { who: Principal; scope: ScopeRef; id: string; action: CriterionAction; fromVersion: number; put: Criterion | null; historyValue?: Criterion; restoredFrom?: number }): Promise<Saved> {
    const { who, scope, id, action, put, restoredFrom } = args;
    const at = deps.clock.now();
    const saved = await deps.unitOfWork.runImmediate((tx): Saved => {
      const history = tx.repo<Sync<CriteriaHistoryStore>>(names.history);
      const settings = tx.repo<Sync<SettingsStore>>(names.settings);
      const latest = history.latest(who.id, id, scope.key)?.version ?? 0;
      if (latest !== args.fromVersion) return { ok: false, reason: 'stale', latest };
      const next = latest + 1;
      const stored: Criterion | undefined = put === null ? args.historyValue : { ...put, version: next };
      if (stored === undefined) throw new Error('commit: a removal needs the value to keep in history');
      const appended = history.append({ id: deps.ids.ulid(), ownerId: who.id, scopeKey: scope.key, criterionId: id, value: JSON.stringify(stored), action, restoredFrom: restoredFrom ?? null, savedAt: at, savedBy: who.id }, latest);
      if (!appended.ok) return { ok: false, reason: 'stale', latest: appended.latest };
      if (put === null) settings.remove(who.id, scope.key, CRITERIA_KEY, id);
      else settings.put({ id: deps.ids.ulid(), ownerId: who.id, scopeKey: scope.key, layer: scope.level, key: CRITERIA_KEY, itemId: id, value: structuredClone(stored), updatedAt: at, updatedBy: who.id });
      deps.record(tx, { who, scope, criterionId: id, action, fromVersion: latest, toVersion: next, at });
      return { ok: true, criterion: stored, version: next };
    });
    if (saved.ok) deps.onChange?.();
    return saved;
  }

  /** Everything that can refuse a criterion before it is written. */
  async function check(criterion: Criterion, scope: ScopeRef, who: Principal): Promise<Refusal | undefined> {
    if (isLocked(defaults.get(criterion.id)) || isLocked(criterion)) return { ok: false, reason: 'locked', message: `${criterion.id} is one of the platform views: it is listed so you can ask why, and it cannot be changed.` };
    const issues = deps.engine.validate(criterion);
    if (issues.length > 0) return { ok: false, reason: 'invalid', issues };
    const base = await baseOf(criterion.id, scope, who);
    if (base !== undefined) {
      const bad = overrideProblems(base, criterion);
      if (bad.length > 0) return { ok: false, reason: 'invalid', issues: bad };
    }
    const here = (await deps.resolver.explain(CRITERIA_KEY, scope, who)).filter((l) => l.from !== 'default' && l.from.key === scope.key);
    if (!here.some((l) => (l.value as Criterion).id === criterion.id) && here.length >= LIMITS.criteriaPerPack) {
      return { ok: false, reason: 'limit', message: `A scope can hold ${LIMITS.criteriaPerPack} criteria of its own. Delete one first.` };
    }
    return undefined;
  }

  const latestOf = async (id: string, scope: ScopeRef, who: Principal): Promise<CriterionVersionRow | undefined> =>
    deps.unitOfWork.run((tx) => tx.repo<Sync<CriteriaHistoryStore>>(names.history).latest(who.id, id, scope.key));

  const save: CriteriaService['save'] = async ({ criterion, scope, fromVersion }, who) => {
    const refused = await check(criterion, scope, who);
    if (refused !== undefined) return refused;
    return commit({ who, scope, id: criterion.id, action: criterion.enabled ? 'save' : 'disable', fromVersion, put: criterion });
  };

  const resolvedOf = async (id: string, scope: ScopeRef, who: Principal): Promise<Criterion | Refusal> => {
    const found = (await resolveAt(scope, who)).find((r) => r.criterion.id === id);
    return found === undefined ? { ok: false, reason: 'not-found', message: `There is no criterion ${id} at this scope.` } : found.criterion;
  };

  return {
    async observe({ scope, results }, who) {
      const now = deps.clock.now();
      const fresh = results.filter((r) => {
        const key = `${who.id}\u0000${scope.key}\u0000${r.criterionId}`;
        const before = lastMark.get(key);
        if (before !== undefined && before.matched === r.matched && before.version === r.version && now - before.at < SEEN_EVERY_MS) return false;
        lastMark.set(key, { at: now, matched: r.matched, version: r.version });
        return true;
      });
      if (fresh.length === 0) return;
      await deps.unitOfWork.runImmediate((tx) => {
        const history = tx.repo<Sync<CriteriaHistoryStore>>(names.history);
        for (const r of fresh) history.markSeen({ ownerId: who.id, scopeKey: scope.key, criterionId: r.criterionId, at: now, matched: r.matched, version: r.version });
      });
    },

    async quiet(scope, who) {
      const rows = await deps.unitOfWork.run((tx) => tx.repo<Sync<CriteriaHistoryStore>>(names.history).seen(who.id, scope.key));
      const cutoff = deps.clock.now() - QUIET_DAYS * 86_400_000;
      return new Map(rows.flatMap((r) => ((r.lastMatchedAt ?? r.firstEvaluatedAt) <= cutoff ? [[r.criterionId, r.lastMatchedAt ?? r.firstEvaluatedAt] as const] : [])));
    },

    async overrides(who) {
      const rows = await deps.unitOfWork.run((tx) => tx.repo<Sync<SettingsStore>>(names.settings).listAll(who.id));
      return rows.filter((r) => r.key === CRITERIA_KEY && r.layer !== 'global').map((r) => ({ criterionId: r.itemId, scope: { level: r.layer, key: r.scopeKey } as ScopeRef }));
    },

    async list(scope, who) {
      return (await resolveAt(scope, who)).map((r) => ({ ...r, locked: isLocked(defaults.get(r.criterion.id)) || isLocked(r.criterion) }));
    },
    save,

    async restore({ criterionId, scope, toVersion, fromVersion }, who) {
      const rows = await deps.unitOfWork.run((tx) => tx.repo<Sync<CriteriaHistoryStore>>(names.history).list(who.id, criterionId, scope.key));
      const old = rows.find((r) => r.version === toVersion);
      if (old === undefined) return { ok: false, reason: 'not-found', message: `${criterionId} has no version ${toVersion} at this scope.` };
      const criterion = JSON.parse(old.value) as Criterion;
      const refused = await check(criterion, scope, who);
      if (refused !== undefined) return refused;
      return commit({ who, scope, id: criterionId, action: 'restore', fromVersion, put: criterion, restoredFrom: toVersion });
    },

    async copy({ criterionId, scope, label }, who) {
      const source = await resolvedOf(criterionId, scope, who);
      if ('ok' in source) return source;
      const existing = new Set((await resolveAt(scope, who)).map((r) => r.criterion.id));
      const prefix = source.id.split('.')[0] as string;
      const base = `${prefix}.custom.${slug(label)}`;
      let id = base;
      for (let n = 2; existing.has(id); n++) id = `${base}-${n}`;
      const { then, ...rest } = source;
      const copy: Criterion = { ...rest, id, label, group: 'Custom', enabled: true, version: 1, ...(then === undefined ? {} : { then: Object.fromEntries(Object.entries(then).filter(([k]) => k !== 'locked')) }) };
      return save({ criterion: copy, scope, fromVersion: 0 }, who);
    },

    async disable({ criterionId, scope, fromVersion }, who) {
      const current = await resolvedOf(criterionId, scope, who);
      if ('ok' in current) return current;
      if (!current.enabled) return { ok: false, reason: 'nothing-to-do', message: `${criterionId} is already off.` };
      return save({ criterion: { ...current, enabled: false }, scope, fromVersion }, who);
    },

    async delete({ criterionId, scope }, who) {
      if (defaults.has(criterionId)) return { ok: false, reason: 'not-allowed', message: `${criterionId} is built in: turn it off, or reset it to the built-in version.` };
      const layers = (await deps.resolver.explain(CRITERIA_KEY, scope, who)).filter((l) => l.from !== 'default' && l.from.key === scope.key && (l.value as Criterion).id === criterionId);
      const item = layers[0]?.value as Criterion | undefined;
      if (item === undefined) return { ok: false, reason: 'not-found', message: `${criterionId} is not saved at this scope.` };
      const latest = (await latestOf(criterionId, scope, who))?.version ?? 0;
      const done = await commit({ who, scope, id: criterionId, action: 'delete', fromVersion: latest, put: null, historyValue: item });
      return done.ok ? { ok: true } : done;
    },

    async reset({ criterionId, scope }, who) {
      const layers = (await deps.resolver.explain(CRITERIA_KEY, scope, who)).filter((l) => l.from !== 'default' && l.from.key === scope.key && (l.value as Criterion).id === criterionId);
      const item = layers[0]?.value as Criterion | undefined;
      if (item === undefined) return { ok: false, reason: 'nothing-to-do', message: `${criterionId} has no override at this scope.` };
      const latest = (await latestOf(criterionId, scope, who))?.version ?? 0;
      const done = await commit({ who, scope, id: criterionId, action: 'reset', fromVersion: latest, put: null, historyValue: item });
      return done.ok ? { ok: true } : done;
    },

    versions: (criterionId, scope, who) => deps.unitOfWork.run((tx) => tx.repo<Sync<CriteriaHistoryStore>>(names.history).list(who.id, criterionId, scope.key)),
  };
}
