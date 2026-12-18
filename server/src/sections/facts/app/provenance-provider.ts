import type { AccountRef, CompiledCriterion, Criterion, FactDefinition, FactProvider, FactSnapshot, LowerFacts, PrKey, Principal, ScopeRef, Tri } from '@prdash/contracts';
import { EXTENSION_CONTRACT_VERSION } from '@prdash/contracts';
import { createCriteriaEngine, factDefinition } from '../../criteria/index.js';
import type { PrCache } from '../../sync/index.js';
import { resolveAccountableHuman, resolveAuthorType, type DetectorResult } from '../domain/provenance.js';

// Who wrote a PR and who answers for it, as facts (F04 T008, AC-F04-1.1, AC-F04-2.1). A stratum-1 provider: it evaluates the enabled
// `agent-detector` criteria in force at the PR's repo scope over the stratum-0 facts below it (`facts.pr`), and resolves them with the
// pure rules of `domain/provenance.ts`. It decides nothing itself: a rule is a criterion a person can read and edit (ADR-0014). Its
// own engine is only a compiler, so the provider needs no handle on the engine that registers it. Nothing here writes or reads a platform.

export const PROVENANCE_PROVIDER_ID = 'facts.provenance';

export interface ProvenanceDeps {
  prs: Pick<PrCache, 'get'>;
  /** The criteria in force at a scope for a person, disabled ones included or not (only enabled `agent-detector` ones are used). */
  criteria: (scope: ScopeRef, who: Principal) => Promise<readonly Criterion[]>;
  /** The directory person an account is linked to, when it is; the fact is then that person's id, else the platform account. */
  personOf?: (sourceId: string, account: AccountRef) => string | undefined | Promise<string | undefined>;
  now?: () => number;
}

const FACTS = ['author.type', 'author.agentName', 'author.agentRule', 'author.accountableHuman'] as const;

const defs = (ids: readonly string[]): FactDefinition[] =>
  ids.map((id) => {
    const d = factDefinition(id);
    if (d === undefined) throw new Error(`the fact catalogue does not define "${id}"`);
    return d;
  });

const text = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

/** What a detector criterion says when it matches; undefined for one whose `then` is not usable (validation should have refused it). */
function detectorOf(c: Criterion): Pick<DetectorResult, 'agent' | 'confidence' | 'type'> | undefined {
  const agent = text(c.then?.['agent']);
  const confidence = c.then?.['confidence'];
  if (agent === undefined || typeof confidence !== 'number') return undefined;
  const type = c.then?.['type'];
  return { agent, confidence, ...(type === 'bot' || type === 'agent' ? { type } : {}) };
}

export function createProvenanceFactProvider(deps: ProvenanceDeps): FactProvider {
  const compiler = createCriteriaEngine();
  const now = deps.now ?? Date.now;
  const compiled = new Map<string, CompiledCriterion | null>();
  /** Compiling costs more than judging, so it is kept by what the criterion is (id, version, parameters, condition) and scope. */
  const compile = (c: Criterion, scope: ScopeRef): CompiledCriterion | undefined => {
    const key = `${scope.key}|${c.id}@${String(c.version)}:${JSON.stringify(c.params ?? null)}:${JSON.stringify(c.when)}`;
    if (!compiled.has(key)) {
      try {
        compiled.set(key, compiler.compile(c, scope));
      } catch {
        compiled.set(key, null);
      }
    }
    return compiled.get(key) ?? undefined;
  };

  return {
    id: PROVENANCE_PROVIDER_ID,
    contract: 'fact-provider',
    contractVersion: EXTENSION_CONTRACT_VERSION,
    stratum: 1,
    facts: defs(FACTS),
    async provide() {
      // Reads the stratum below it, so the engine calls `provideAbove`.
    },
    async provideAbove(pr: PrKey, principal: Principal, into: Map<string, unknown>, lower: LowerFacts) {
      const cached = await deps.prs.get(pr);
      if (cached === undefined) return;
      const scope: ScopeRef = { level: 'repo', key: cached.scopeKey };
      const snapshot: FactSnapshot = { prKey: pr, principal, scope, now: now(), get: (id) => lower.get(id) };
      const detectors: DetectorResult[] = [];
      for (const c of await deps.criteria(scope, principal)) {
        if (c.kind !== 'agent-detector' || !c.enabled) continue;
        const then = detectorOf(c);
        if (then === undefined) continue;
        const criterion = compile(c, scope);
        // A detector that cannot be compiled or judged is `unknown`, never "no": a PR it could have named is not called human.
        let result: Tri = 'unknown';
        if (criterion !== undefined) {
          try {
            result = criterion.eval(snapshot);
          } catch {
            result = 'unknown';
          }
        }
        detectors.push({ id: c.id, ...then, result });
      }
      const d = cached.detail;
      const kindFact = lower.get('author.accountKind');
      const accountKind = kindFact === 'person' || kindFact === 'service' || kindFact === 'bot' ? kindFact : undefined;
      const author = resolveAuthorType(accountKind, detectors);
      if (author.type !== 'unknown') into.set('author.type', author.type);
      if (author.agentName !== undefined) into.set('author.agentName', author.agentName);
      if (author.agentRule !== undefined) into.set('author.agentRule', author.agentRule);
      // Only a PR an agent wrote has an accountable human; for any other the fact says nothing.
      if (author.type !== 'agent') return;
      // The directory is asked before the pure rule runs, so the rule stays synchronous: for the accounts that could answer.
      const linked = new Map<string, string>();
      for (const a of [d.author, ...(d.assignees ?? [])]) {
        const person = await deps.personOf?.(cached.sourceId, a);
        if (person !== undefined) linked.set(a.platformUserId, person);
      }
      const refOf = (a: AccountRef): string => linked.get(a.platformUserId) ?? `acct:${cached.sourceId}:${a.platformUserId}`;
      const who = resolveAccountableHuman({ platform: cached.sourceId.startsWith('ado:') ? 'ado' : 'github', accountKind, author: d.author, assignees: d.assignees, refOf });
      if (who.state === 'known') into.set('author.accountableHuman', who.ref);
      else if (who.state === 'unowned') into.set('author.accountableHuman', '');
    },
  };
}
