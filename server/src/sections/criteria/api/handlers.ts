// The criteria routes (ADR-0014, F17 T011): list, read, save, copy, disable, delete, reset, restore, versions, and the fact
// catalogue, the floors and the views. A refusal is a normal answer the editor shows (200 with `ok: false` and the issues,
// each naming the floor that refused it); only a malformed request or an unknown criterion is an error. Every write route is a POST
// behind the launch token like the rest of the API. Nothing here returns a credential, a locator or PR text.

import type { Criterion, Principal, ScopeRef, SettingsResolver } from '@prdash/contracts';
import { CRITERIA_PREVIEW_LIST, routes, type CriteriaItem, type CriteriaScope, type CriteriaWriteResponse, type CriterionDto } from '@prdash/shared';
import { ApiFailure, handler, type Handler } from '../../../api.js';
import type { Engine } from '../domain/engine.js';
import { FACT_CATALOG_VERSION } from '../domain/catalogue.js';
import { traceLines } from '../domain/explain.js';
import { floors } from '../domain/floors.js';
import type { CriteriaMatcher, MatchedPr } from './matcher.js';
import { OPERATORS } from '../domain/operators.js';
import type { CriteriaService, Refusal, Saved } from '../app/service.js';
import { CRITERIA_KEY, type ResolvedCriterion } from '../app/settings.js';

export interface CriteriaHandlerDeps {
  service: CriteriaService;
  engine: Pick<Engine, 'catalogue' | 'unavailable' | 'validate' | 'compile'>;
  /** Judges a compiled criterion over the queue's PRs (built in `ranking`); without it the preview and explain routes say they are not available. */
  matcher?: CriteriaMatcher;
  resolver: SettingsResolver;
  /** Who is asking: the local principal. */
  principal: Principal;
}

const GLOBAL: ScopeRef = { level: 'global', key: 'global' };
const LEVELS = ['global', 'source', 'org', 'repo'] as const;

function scopeOf(level: string | undefined, key: string | undefined): ScopeRef {
  if ((level === undefined || level === '') && (key === undefined || key === '')) return GLOBAL;
  if (!(LEVELS as readonly string[]).includes(level ?? '')) throw new ApiFailure(400, 'bad-request', `level must be one of ${LEVELS.join(', ')}`);
  if (level === 'global') return GLOBAL;
  if (key === undefined || key === '') throw new ApiFailure(400, 'bad-request', `a ${level} scope needs its key`);
  return { level: level as ScopeRef['level'], key };
}

const tri = (v: unknown): 'true' | 'false' | 'unknown' => (v === true ? 'true' : v === false ? 'false' : 'unknown');

/** The wire form of a criterion: plain JSON, nothing undefined. */
const dto = (c: Criterion): CriterionDto => JSON.parse(JSON.stringify(c)) as CriterionDto;
const fromDto = (c: CriterionDto): Criterion => c as unknown as Criterion;
const scopeDto = (s: ScopeRef): CriteriaScope => ({ level: s.level, key: s.key });

/** The scopes below Global that store each criterion, by criterion id. */
type Overrides = ReadonlyMap<string, CriteriaScope[]>;

function item(r: ResolvedCriterion & { locked: boolean }, quiet: ReadonlyMap<string, number> = new Map(), overrides: Overrides = new Map()): CriteriaItem {
  const since = quiet.get(r.criterion.id);
  return {
    ...(since === undefined ? {} : { matchesNothingSince: since }),
    criterion: dto(r.criterion), locked: r.locked, from: r.from === 'default' ? 'default' : scopeDto(r.from),
    overriddenAt: overrides.get(r.criterion.id) ?? [], issues: r.issues.map((i) => ({ criterionId: i.criterionId, path: i.path, message: i.message, ...(i.floor === undefined ? {} : { floor: i.floor }) })),
  };
}

function written(r: Saved | Refusal | { ok: true }): CriteriaWriteResponse {
  if (r.ok) return 'criterion' in r ? { ok: true, criterion: dto(r.criterion), version: r.version } : { ok: true };
  if (r.reason === 'invalid') return { ok: false, reason: 'invalid', issues: r.issues.map((i) => ({ criterionId: i.criterionId, path: i.path, message: i.message, ...(i.floor === undefined ? {} : { floor: i.floor }) })) };
  if (r.reason === 'stale') return { ok: false, reason: 'stale', latest: r.latest };
  return { ok: false, reason: r.reason, message: r.message };
}

export function criteriaHandlers(deps: CriteriaHandlerDeps): Handler[] {
  const { service, principal } = deps;
  const sc = (s: CriteriaScope): ScopeRef => scopeOf(s.level, s.key);
  const list = (scope: ScopeRef) => service.list(scope, principal);
  /** What the queue supplies itself, told to `compile` so an unknown among those facts is "not known for this PR". */
  const supplied = deps.matcher?.supplied === undefined ? {} : { supplied: deps.matcher.supplied };
  const overridesOf = async (): Promise<{ by: Overrides; all: { criterionId: string; scope: ScopeRef }[] }> => {
    const all = await service.overrides(principal);
    const by = new Map<string, CriteriaScope[]>();
    for (const o of all) by.set(o.criterionId, [...(by.get(o.criterionId) ?? []), scopeDto(o.scope)]);
    return { by, all };
  };

  return [
    handler(routes.criteria, async ({ query }) => {
      const scope = scopeOf(query.level, query.key);
      const quiet = await service.quiet(scope, principal);
      const { by, all } = await overridesOf();
      const counts = new Map<string, { level: ScopeRef['level']; key: string; count: number }>();
      for (const o of all) {
        const id = `${o.scope.level}:${o.scope.key}`;
        counts.set(id, { level: o.scope.level, key: o.scope.key, count: (counts.get(id)?.count ?? 0) + 1 });
      }
      const here = counts.get(`${scope.level}:${scope.key}`)?.count ?? 0;
      return { scope: scopeDto(scope), criteria: (await list(scope)).map((r) => item(r, quiet, by)), overrideCount: here, overrideScopes: [...counts.values()] };
    }),

    handler(routes.criterion, async ({ query }) => {
      const scope = scopeOf(query.level, query.key);
      const found = (await list(scope)).find((r) => r.criterion.id === query.id);
      if (found === undefined) throw new ApiFailure(404, 'not-found', `There is no criterion ${query.id} at this scope.`);
      const explained = await deps.resolver.explain(CRITERIA_KEY, scope, principal);
      const layers = explained.flatMap((l) => {
        const values = (Array.isArray(l.value) ? l.value : [l.value]) as Criterion[];
        const mine = values.find((c) => c.id === query.id);
        return mine === undefined ? [] : [{ from: l.from === 'default' ? ('default' as const) : scopeDto(l.from), criterion: dto(mine) }];
      });
      const versions = await service.versions(query.id, scope, principal);
      return { item: item(found, new Map(), (await overridesOf()).by), layers, latestVersion: versions[0]?.version ?? 0 };
    }),

    handler(routes.criterionVersions, async ({ query }) => {
      const scope = scopeOf(query.level, query.key);
      const rows = await service.versions(query.id, scope, principal);
      return { versions: rows.map((r) => ({ version: r.version, action: r.action, restoredFrom: r.restoredFrom, savedAt: r.savedAt, criterion: dto(JSON.parse(r.value) as Criterion) })) };
    }),

    handler(routes.saveCriterion, async ({ body }) => written(await service.save({ criterion: fromDto(body.criterion), scope: sc(body.scope), fromVersion: body.fromVersion }, principal))),
    handler(routes.copyCriterion, async ({ body }) => written(await service.copy({ criterionId: body.criterionId, scope: sc(body.scope), label: body.label }, principal))),
    handler(routes.disableCriterion, async ({ body }) => written(await service.disable({ criterionId: body.criterionId, scope: sc(body.scope), fromVersion: body.fromVersion }, principal))),
    handler(routes.deleteCriterion, async ({ body }) => written(await service.delete({ criterionId: body.criterionId, scope: sc(body.scope) }, principal))),
    handler(routes.resetCriterion, async ({ body }) => written(await service.reset({ criterionId: body.criterionId, scope: sc(body.scope) }, principal))),
    handler(routes.restoreCriterion, async ({ body }) => written(await service.restore({ criterionId: body.criterionId, scope: sc(body.scope), toVersion: body.toVersion, fromVersion: body.fromVersion }, principal))),

    handler(routes.criteriaPreview, async ({ body }) => {
      const matcher = deps.matcher;
      if (matcher === undefined) throw new ApiFailure(404, 'not-found', 'The preview is not available here.');
      const scope = body.scope === undefined ? GLOBAL : sc(body.scope);
      const draft = fromDto(body.criterion);
      const issues = deps.engine.validate(draft);
      if (issues.length > 0) return { ok: false as const, reason: 'invalid' as const, issues: issues.map((i) => ({ criterionId: i.criterionId, path: i.path, message: i.message, ...(i.floor === undefined ? {} : { floor: i.floor }) })) };
      const inForce = (await list(scope)).find((r) => r.criterion.id === draft.id && r.criterion.enabled && r.issues.length === 0);
      const report = await matcher.preview(principal, deps.engine.compile(draft, scope, supplied), inForce === undefined ? undefined : deps.engine.compile(inForce.criterion, scope, supplied), CRITERIA_PREVIEW_LIST, scope);
      const wire = (m: MatchedPr) => ({
        prKey: m.prKey, repo: m.repo, number: m.number, title: m.title.slice(0, 300), now: tri(m.now), before: m.before === 'none' ? ('none' as const) : tri(m.before), trace: traceLines(m.trace),
      });
      return { ok: true as const, considered: report.considered, was: report.was, matching: report.matching, unknown: report.unknown, joined: report.joined, left: report.left, joins: report.joins.map(wire), leaves: report.leaves.map(wire) };
    }),

    handler(routes.criteriaExplain, async ({ query }) => {
      const matcher = deps.matcher;
      if (matcher === undefined) throw new ApiFailure(404, 'not-found', 'The explanation is not available here.');
      const scope = scopeOf(query.level, query.key);
      const found = (await list(scope)).find((r) => r.criterion.id === query.id);
      if (found === undefined) throw new ApiFailure(404, 'not-found', `There is no criterion ${query.id} at this scope.`);
      if (found.issues.length > 0) throw new ApiFailure(409, 'conflict', `${query.id} does not validate, so it judges nothing: ${found.issues[0]?.message ?? ''}`);
      const answer = await matcher.explain(principal, deps.engine.compile(found.criterion, scope, supplied), query.prKey, scope);
      if (answer === undefined) throw new ApiFailure(404, 'not-found', 'That PR is not in your queue.');
      return { criterionId: found.criterion.id, version: found.criterion.version, scope: scopeDto(scope), prKey: query.prKey, result: tri(answer.result), trace: traceLines(answer.trace) };
    }),

    handler(routes.criteriaFacts, () => {
      const unavailable = deps.engine.unavailable(deps.matcher?.supplied);
      return {
        catalogVersion: FACT_CATALOG_VERSION,
        operators: OPERATORS.map((o) => ({ op: o.op, appliesTo: [...o.appliesTo], template: o.template })),
        facts: [...deps.engine.catalogue().values()].map((f) => ({
          id: f.id, type: f.type, label: f.label, description: f.description, example: f.example ?? null, origin: f.origin, stratum: f.stratum,
          ...(f.enumValues === undefined ? {} : { enumValues: [...f.enumValues] }), ...(f.unit === undefined ? {} : { unit: f.unit }),
          ...(f.perFile === undefined ? {} : { perFile: f.perFile }), ...(f.deprecated === undefined ? {} : { deprecated: f.deprecated }),
          platforms: [...f.platforms], viewerRelative: f.viewerRelative, available: !unavailable.has(f.id), section: f.section,
        })),
      };
    }),

    handler(routes.criteriaFloors, () => ({ floors: floors().map((f) => ({ id: f.id, text: f.text, ...(f.kind === undefined ? {} : { kind: f.kind }) })) })),

    handler(routes.criteriaViews, async ({ query }) => {
      const scope = scopeOf(query.level, query.key);
      const views = (await list(scope)).filter((r) => r.criterion.kind === 'view' && r.criterion.enabled && r.issues.length === 0);
      const order = (c: Criterion): number => (typeof c.then?.['order'] === 'number' ? c.then['order'] : Number.MAX_SAFE_INTEGER);
      return {
        views: views.map((r) => r.criterion).sort((a, b) => order(a) - order(b) || a.label.localeCompare(b.label)).map((c) => ({
          id: c.id, label: c.label, ...(c.group === undefined ? {} : { group: c.group }), section: String(c.then?.['section'] ?? ''),
          ...(typeof c.then?.['order'] === 'number' ? { order: c.then['order'] } : {}), version: c.version,
        })),
      };
    }),
  ] as unknown as Handler[];
}
