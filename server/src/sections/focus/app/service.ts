import type { Criterion, FactSnapshot, FocusStateStore, MatchedCriterion, PrKey, Principal, ScopeRef, Tri } from '@prdash/contracts';
import { FOCUS_REASON_IDS, type FocusReasonId, type FocusResponse, type FocusUrgency } from '@prdash/shared';
import type { Engine } from '../../criteria/index.js';
import { buildFocus, type FocusLocalState, type FocusMatch, type SystemAlertItem } from '../domain/build.js';
import { selectCandidates, type FocusCandidate } from '../domain/candidates.js';
import { FOCUS_REASONS, type FocusReasonModule, type ReasonExtras } from '../domain/reasons/index.js';
import type { FocusSettings } from './settings.js';

/**
 * The Focus service (F03 T009, plan D2): the list is derived on read from the queue's candidates, the criteria engine, the other
 * sections' ports and Focus's own local state. Nothing here stores the list or calls a platform: a read makes no write call.
 * Everything it needs arrives as a port, so a test hands it a fixed clock and small fakes.
 */
export interface FocusServiceDeps {
  /** The queue's open PRs for this user (`QueueReadPort`), already ranked. Drafts come with `draft` set when the queue lists them. */
  candidates: { list(who: Principal): Promise<readonly FocusCandidate[]> };
  /** The queue's "Show draft PRs" setting; off by default. */
  showDrafts(who: Principal): Promise<boolean>;
  /** The criteria in force at a scope, resolved through the settings cascade (`CriteriaService.list`). */
  criteria: { list(scope: ScopeRef, who: Principal): Promise<readonly { criterion: Criterion }[]> };
  engine: Pick<Engine, 'buildSnapshot' | 'compile' | 'catalogue'>;
  /** The scope a PR's criteria resolve at: its repository. */
  scopeOf(prKey: string): ScopeRef;
  state: FocusStateStore;
  settings(who: Principal): Promise<FocusSettings>;
  now(): number;
  /** The five reasons. Default: the built-in ones. */
  reasons?: readonly FocusReasonModule[];
  /** What other sections know about a PR for a card block (who requested, the mention, the owning rule). Parts it lacks show as "not known". */
  extras?(record: FocusCandidate, snapshot: FactSnapshot, who: Principal): Promise<ReasonExtras>;
  /** The urgency criteria a PR meets (T013). Default: none. */
  urgency?(record: FocusCandidate, snapshot: FactSnapshot, who: Principal): Promise<readonly FocusUrgency[]>;
  /** Problems that are not about a PR, such as an expiring credential (`SystemAlertSource`). Default: none. */
  alerts?(now: number): Promise<readonly SystemAlertItem[]>;
  /** Reviews in progress, for the slots chip (T036). Default: none. */
  reviewsInProgress?(who: Principal): Promise<number>;
  /** The name of a person in the directory, for the Away banner (T037). Default: their id. */
  personName?(id: string): Promise<string | undefined>;
}

export interface FocusService {
  /** The list, the counts and the rest of the screen. `ff` filters Other to one reason and changes no count. */
  read(who: Principal, query?: { ff?: FocusReasonId }): Promise<FocusResponse>;
  /** The number on the nav: Critical plus Other. The same number `read` returns. */
  count(who: Principal): Promise<number>;
}

/** The view criteria that decide membership of a reason: those whose `then.section` is `focus.<id>`. */
const sectionOf = (c: Criterion): string | undefined => (c.kind === 'view' && c.enabled && typeof c.then?.['section'] === 'string' ? (c.then['section'] as string) : undefined);

export function createFocusService(deps: FocusServiceDeps): FocusService {
  const reasons = deps.reasons ?? FOCUS_REASONS;

  /** The enabled `focus.*` view criteria at a scope, by reason. Resolved once per scope per read: most PRs of a repository share it. */
  async function criteriaByReason(scope: ScopeRef, who: Principal): Promise<Map<FocusReasonId, Criterion[]>> {
    const out = new Map<FocusReasonId, Criterion[]>();
    for (const { criterion } of await deps.criteria.list(scope, who)) {
      const section = sectionOf(criterion);
      const reason = FOCUS_REASON_IDS.find((id) => section === `focus.${id}`);
      if (reason !== undefined) out.set(reason, [...(out.get(reason) ?? []), criterion]);
    }
    return out;
  }

  /** Which reasons a PR has, which could not be judged, and its urgency. Membership is the criteria's; the reason only writes the block. */
  async function matchOne(record: FocusCandidate, who: Principal, now: number, cache: Map<string, Map<FocusReasonId, Criterion[]>>): Promise<FocusMatch> {
    const scope = deps.scopeOf(record.prKey);
    const scopeId = `${scope.level}:${scope.key}`;
    let byReason = cache.get(scopeId);
    if (byReason === undefined) {
      byReason = await criteriaByReason(scope, who);
      cache.set(scopeId, byReason);
    }
    const snapshot = await deps.engine.buildSnapshot(record.prKey as PrKey, who, scope, now);
    const entries: FocusMatch['reasons'][number][] = [];
    const unknown: FocusMatch['unknown'][number][] = [];
    for (const module of reasons) {
      const criteria = byReason.get(module.reasonId) ?? [];
      const results = criteria.map((c) => ({ c, compiled: deps.engine.compile(c, scope) })).map(({ c, compiled }) => ({ c, compiled, result: compiled.eval(snapshot) as Tri }));
      const matched: MatchedCriterion[] = results.filter((r) => r.result === true).map((r) => ({ id: r.c.id, version: r.c.version, label: r.c.label }));
      if (matched.length > 0) {
        entries.push(module.block({ record, snapshot, matched, extras: (await deps.extras?.(record, snapshot, who)) ?? {} }));
        continue;
      }
      // A criterion that cannot tell is not a match (FR-021); the PR is counted as not judged, with the facts that were not known.
      const lacking = [...new Set(results.filter((r) => r.result === 'unknown').flatMap((r) => [...r.compiled.factsUsed].filter((f) => snapshot.get(f) === 'unknown')))];
      if (lacking.length > 0) {
        const labels = lacking.map((f) => deps.engine.catalogue().get(f)?.label ?? f);
        unknown.push({ reason: module.reasonId, because: `${labels.slice(0, 3).join(', ').toLowerCase()} ${labels.length > 3 ? 'and others are' : labels.length === 1 ? 'is' : 'are'} not known yet`.replace(/^./, (ch) => ch.toUpperCase()).slice(0, 200) });
      }
    }
    return { prKey: record.prKey, reasons: entries, urgency: [...((await deps.urgency?.(record, snapshot, who)) ?? [])], unknown };
  }

  async function localState(who: Principal, now: number, settings: FocusSettings): Promise<FocusLocalState> {
    const owner = who.id;
    const [snoozes, hides, away, followUps, used] = await Promise.all([
      deps.state.activeSnoozes(owner), deps.state.activeHides(owner, now), deps.state.activeAway(owner), deps.state.followUps(owner), deps.reviewsInProgress?.(who) ?? Promise.resolve(0),
    ]);
    const backup = away === undefined ? undefined : { id: away.backupPersonId, name: (await deps.personName?.(away.backupPersonId)) ?? away.backupPersonId };
    return {
      snoozed: new Set(snoozes.map((s) => s.prKey)),
      hides: new Map(hides.map((h) => [h.subject, h.untilAt])),
      // Requests that arrive while away are held by the Away task (T037); until it lands none are.
      awayHeld: new Set<string>(),
      ...(away === undefined || backup === undefined ? {} : { away: { until: away.untilAt, backup } }),
      slots: { used, cap: settings.reviewSlotCap },
      followUps: followUps.map((f) => ({ id: f.id, ...(f.prKey === null ? {} : { prKey: f.prKey }), note: f.note, ...(f.dueAt === null ? {} : { dueAt: f.dueAt }), origin: f.origin, createdAt: f.createdAt })),
      warnAt: settings.criticalWarnAt,
    };
  }

  async function read(who: Principal, query: { ff?: FocusReasonId } = {}): Promise<FocusResponse> {
    const now = deps.now();
    const [records, show, settings, alerts] = await Promise.all([deps.candidates.list(who), deps.showDrafts(who), deps.settings(who), deps.alerts?.(now) ?? Promise.resolve([])]);
    const candidates = selectCandidates(records, show);
    const cache = new Map<string, Map<FocusReasonId, Criterion[]>>();
    const matches: FocusMatch[] = [];
    for (const record of candidates.open) matches.push(await matchOne(record, who, now, cache));
    return buildFocus(candidates, matches, alerts, await localState(who, now, settings), now, query.ff);
  }

  return { read, count: async (who) => (await read(who)).count };
}
