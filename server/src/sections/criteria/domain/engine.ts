// The criteria engine facade (ADR-0014, F17 T006): the one object the rest of the app talks to. It owns the catalogue, the
// operators, the FactProvider registry and the compiler's cache, and implements the `CriteriaEngine` contract:
//   validate    the schema validator plus the catalogue, operator-vs-fact-type, per-file use, strata and a trial compile
//   compile     cached by (id, version, scope); the result carries `eval` and `explain`
//   evaluate    every enabled criterion of a kind for one snapshot, `user AND floor`, strata order
//   explain     one criterion for one snapshot, with its floor as a trace node
//   buildSnapshot  runs the providers into one map; a fact with no provider, one the PR's platform lacks, or one whose provider
//                  failed is `unknown`, never absent and never a guess.
// A provider may fill only the ids it declares, and those must be in the catalogue; two providers may not own one fact.
// The criteria in force for a scope come from `deps.criteria` (the service reads them through the settings resolver, T008/T010);
// the engine never reads settings itself. Pure of I/O except the providers it is given.

import type {
  CompiledCriterion, CriteriaEngine, Criterion, CriterionKind, Explanation, FactDefinition, FactProvider, FactSnapshot, LowerFacts, PrKey, Principal,
  ScopeRef, Tri, Trace, ValidationIssue,
} from '@prdash/contracts';
import { FACT_CATALOGUE } from './catalogue.js';
import { CompileError, createCompiler, type CompileContext, type Compiled } from './compile.js';
import { evaluate as evaluateCompiled } from './evaluate.js';
import { explain as explainCompiled } from './explain.js';
import { applyFloor, withFloor, type FloorOptions } from './floors.js';
import { OPERATORS, operator } from './operators.js';
import { validatePack, type Pack } from './pack.js';
import { validateCriterion, type Catalogue } from './schema.js';
import { evaluationOrder, strataIssues } from './strata.js';

export interface CriteriaEngineDeps {
  /** Defaults to the built-in catalogue. */
  catalogue?: readonly FactDefinition[];
  providers?: readonly FactProvider[];
  /** The criteria in force for a scope, merged and resolved by the service. Defaults to none. */
  criteria?: (scope: ScopeRef) => readonly Criterion[];
  /** What a `{ setting }` value and a business day resolve to at a scope. */
  context?: (scope: ScopeRef) => CompileContext;
  floorOptions?: (scope: ScopeRef) => FloorOptions;
}

/** What a caller can tell the engine about the facts it will judge with. */
export interface CompileOptions {
  /** Facts the caller supplies itself (the queue's own), though no registered provider fills them: an unknown among them is "not known for this PR", not "not available yet". */
  supplied?: ReadonlySet<string>;
}

export interface Engine extends CriteriaEngine {
  registerProvider(provider: FactProvider): void;
  providers(): readonly FactProvider[];
  /** Facts in the catalogue that no registered provider fills yet, less any the caller supplies; an unknown among them says "not available yet". */
  unavailable(supplied?: ReadonlySet<string>): ReadonlySet<string>;
  /** `compile` of the contract, told which facts the caller supplies. Left out, nothing changes. */
  compile(c: Criterion, scope: ScopeRef, options?: CompileOptions): CompiledCriterion;
  catalogue(): ReadonlyMap<string, FactDefinition>;
  buildSnapshot(pr: PrKey, principal: Principal, scope: ScopeRef, now: number): Promise<FactSnapshot>;
  /** Every enabled, valid criterion at a scope, compiled once and in strata order: evaluate it over many snapshots without paying for validation again. */
  prepare(scope: ScopeRef, kind?: CriterionKind): { id: string; version: number; kind: CriterionKind; criterion: CompiledCriterion }[];
  /** Evaluation without the contract's async shape, for a snapshot already built. */
  evaluateSync(kind: CriterionKind, s: FactSnapshot): { id: string; version: number; result: Tri }[];
  /** The facts whose provider threw while building the last snapshots, for the Activity log. */
  providerFailures(): readonly { provider: string; message: string }[];
}

const PLATFORMS = { 'gh:': 'github', 'ado:': 'ado' } as const;
const isPerFileIssue = (path: string, message: string, id: string): ValidationIssue => ({ criterionId: id, path, message });

export function createCriteriaEngine(deps: CriteriaEngineDeps = {}): Engine {
  const defs = new Map((deps.catalogue ?? FACT_CATALOGUE).map((f) => [f.id, f]));
  const known: Catalogue = { facts: new Set(defs.keys()), ops: new Set(OPERATORS.map((o) => o.op)) };
  const compiler = createCompiler();
  const owners = new Map<string, FactProvider>();
  const registered: FactProvider[] = [];
  const failures: { provider: string; message: string }[] = [];

  const registerProvider = (p: FactProvider): void => {
    if (p.contract !== 'fact-provider') throw new Error(`${p.id}: contract is "${p.contract}", not fact-provider`);
    if (registered.some((r) => r.id === p.id)) throw new Error(`fact provider "${p.id}" is already registered`);
    for (const f of p.facts) {
      const def = defs.get(f.id);
      if (def === undefined) throw new Error(`fact provider "${p.id}" declares "${f.id}", which the catalogue does not define`);
      if (def.type !== f.type) throw new Error(`fact provider "${p.id}" declares "${f.id}" as ${f.type}; the catalogue says ${def.type}`);
      const owner = owners.get(f.id);
      if (owner !== undefined) throw new Error(`fact "${f.id}" is already provided by "${owner.id}"; "${p.id}" cannot also provide it`);
    }
    for (const f of p.facts) owners.set(f.id, p);
    registered.push(p);
  };
  for (const p of deps.providers ?? []) registerProvider(p);

  const ctxFor = (scope: ScopeRef): CompileContext => deps.context?.(scope) ?? {};

  // A criterion object is immutable once stored (a save makes a new one), so what validating it found is remembered by identity.
  const validated = new WeakMap<Criterion, ValidationIssue[]>();
  const validate = (c: Criterion): ValidationIssue[] => {
    const hit = validated.get(c);
    if (hit !== undefined) return hit;
    const issues = validateUncached(c);
    validated.set(c, issues);
    return issues;
  };
  const validateUncached = (c: Criterion): ValidationIssue[] => {
    const found = validateCriterion(c, known);
    if (found.length > 0) return found;
    const out: ValidationIssue[] = [];
    const id = c.id;
    const visit = (cond: unknown, path: string, inFile: boolean): void => {
      const r = cond as Record<string, unknown>;
      for (const k of ['all', 'any'] as const) if (Array.isArray(r[k])) (r[k] as unknown[]).forEach((x, i) => visit(x, `${path}.${k}[${i}]`, inFile));
      if ('not' in r) visit(r['not'], `${path}.not`, inFile);
      for (const q of ['anyFile', 'allFiles', 'noFile']) {
        if (q in r) {
          if (inFile) out.push(isPerFileIssue(`${path}.${q}`, 'a file quantifier cannot be nested inside another', id));
          visit(r[q], `${path}.${q}`, true);
        }
      }
      if (typeof r['fact'] === 'string') {
        const def = defs.get(r['fact']);
        const o = operator(String(r['op']));
        if (def !== undefined && o !== undefined && !o.appliesTo.includes(def.type)) out.push(isPerFileIssue(`${path}.op`, `"${o.op}" cannot test ${def.label.toLowerCase()}, which is ${def.type} (it applies to ${o.appliesTo.join(', ')})`, id));
        if (def?.perFile === true && !inFile) out.push(isPerFileIssue(`${path}.fact`, `${def.label.toLowerCase()} is about one changed file: use it inside anyFile, allFiles or noFile`, id));
        if (def !== undefined && def.perFile !== true && inFile) out.push(isPerFileIssue(`${path}.fact`, `${def.label.toLowerCase()} is about the whole PR: inside a file quantifier only per-file facts can be read`, id));
      }
    };
    visit(c.when, 'when', false);
    out.push(...strataIssues([c], defs));
    if (out.length > 0) return out;
    try {
      compiler.compile(c, { level: 'global', key: 'global' } as ScopeRef, {});
    } catch (e) {
      if (e instanceof CompileError) return e.issues;
      throw e;
    }
    return [];
  };

  const toCompiled = (c: Criterion, compiled: Compiled, floorOpts: FloorOptions, supplied?: ReadonlySet<string>): CompiledCriterion => ({
    id: c.id,
    version: c.version,
    scope: compiled.scope,
    factsUsed: compiled.factsUsed,
    eval: (s) => applyFloor(c.kind, evaluateCompiled(compiled, s), s, floorOpts),
    explain: (s) => withFloor(c.kind, explainCompiled(compiled, s, { catalogue: defs, unavailable: unavailable(supplied) }), s, floorOpts),
  });

  const unavailable = (supplied?: ReadonlySet<string>): ReadonlySet<string> => new Set([...defs.keys()].filter((id) => !owners.has(id) && defs.get(id)?.origin !== 'criteria' && supplied?.has(id) !== true));

  const compile = (c: Criterion, scope: ScopeRef, options: CompileOptions = {}): CompiledCriterion => {
    const issues = validate(c);
    if (issues.length > 0) throw new CompileError(issues);
    return toCompiled(c, compiler.compile(c, scope, ctxFor(scope)), deps.floorOptions?.(scope) ?? {}, options.supplied);
  };

  const buildSnapshot = async (pr: PrKey, principal: Principal, scope: ScopeRef, now: number): Promise<FactSnapshot> => {
    const values = new Map<string, unknown>();
    // Providers run stratum by stratum, lowest first; those of one stratum run together and see only what the strata below filled.
    const strata = [...new Set(registered.map((p) => p.stratum ?? 0))].sort((a, b) => a - b);
    for (const stratum of strata) {
      const below = new Map(values);
      const lower: LowerFacts = { get: (id) => (below.has(id) ? below.get(id) : 'unknown') };
      await Promise.all(
        registered
          .filter((p) => (p.stratum ?? 0) === stratum)
          .map(async (p) => {
            const into = new Map<string, unknown>();
            try {
              await (p.provideAbove === undefined ? p.provide(pr, principal, into) : p.provideAbove(pr, principal, into, lower));
            } catch (e) {
              failures.push({ provider: p.id, message: e instanceof Error ? e.message : String(e) });
              return;
            }
            const declared = new Set(p.facts.map((f) => f.id));
            for (const [id, v] of into) if (declared.has(id)) values.set(id, v);
          }),
      );
    }
    const platform = typeof values.get('platform') === 'string' ? (values.get('platform') as string) : Object.entries(PLATFORMS).find(([prefix]) => pr.startsWith(prefix))?.[1];
    return {
      prKey: pr,
      principal,
      scope,
      now,
      get(id: string): unknown {
        const def = defs.get(id);
        if (def === undefined) return 'unknown';
        if (platform !== undefined && !def.platforms.includes(platform as 'github' | 'ado')) return 'unknown';
        return values.has(id) ? values.get(id) : 'unknown';
      },
    };
  };

  const prepare: Engine['prepare'] = (scope, kind) => {
    const all = (deps.criteria?.(scope) ?? []).filter((c) => (kind === undefined || c.kind === kind) && c.enabled && validate(c).length === 0);
    return evaluationOrder(all, defs).map((c) => ({ id: c.id, version: c.version, kind: c.kind, criterion: compile(c, scope) }));
  };

  const evaluateSync = (kind: CriterionKind, s: FactSnapshot): { id: string; version: number; result: Tri }[] =>
    prepare(s.scope, kind).map((p) => ({ id: p.id, version: p.version, result: p.criterion.eval(s) }));

  const explain = async (criterionId: string, s: FactSnapshot): Promise<Trace & Explanation> => {
    const c = (deps.criteria?.(s.scope) ?? []).find((x) => x.id === criterionId);
    if (c === undefined) throw new Error(`no criterion "${criterionId}" at this scope`);
    const trace = compile(c, s.scope).explain(s);
    return { ...trace, data: { criterionId, version: c.version, kind: c.kind }, resolvedFrom: s.scope };
  };

  const importPack: CriteriaEngine['importPack'] = async (pack) => {
    const report = validatePack(pack as unknown as Pack, known);
    if (!report.ok) return { added: [], rejected: report.issues };
    const rejected = [...report.rejected];
    const added: string[] = [];
    for (const c of report.accepted) {
      const issues = validate(c);
      if (issues.length > 0) rejected.push(...issues);
      else added.push(c.id);
    }
    return { added, rejected };
  };

  return {
    validate,
    compile,
    evaluate: async (kind, s) => evaluateSync(kind, s),
    prepare,
    evaluateSync,
    explain,
    importPack,
    registerProvider,
    providers: () => [...registered],
    unavailable,
    catalogue: () => defs,
    buildSnapshot,
    providerFailures: () => [...failures],
  };
}
