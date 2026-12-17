// Contract test kits for the criteria engine's extension points (ADR-0014, F17): FactProvider, CriteriaOperator and
// SystemAlertSource, and the data kinds `urgency` and `auto-review`. They import vitest, so only test files import them:
// reachable as `@prdash/contracts/kits/criteria`, never from the barrel.

import { describe, expect, it } from 'vitest';
import type { CriteriaOperator, FactProvider, SystemAlertSource } from './criteria.js';
import { alertProblems, criterionProblems, factDefinitionProblems, isTri, operatorProblems } from './extension-shapes.kit.js';
import { expectNoProblems, expectRegistersAtHostVersion } from './kit-support.js';
import { EXTENSION_CONTRACT_VERSION } from './extension.js';
import type { PrKey, Principal, Ulid } from './storage.js';

const PRINCIPAL: Principal = { id: '01KITKITKITKITKITKITKITKIT' as Ulid, kind: 'local' };

export interface ProviderUnderTest {
  provider: FactProvider;
  /** A PR the provider can read. */
  pr: PrKey;
}

export function factProviderContract(name: string, factory: () => ProviderUnderTest | Promise<ProviderUnderTest>): void {
  describe(`FactProvider contract: ${name}`, () => {
    it('registers at the host contract version', async () => {
      expectRegistersAtHostVersion((await factory()).provider, 'fact-provider', EXTENSION_CONTRACT_VERSION);
    });

    it('declares well-formed facts, each id once', async () => {
      const { provider } = await factory();
      expect(provider.facts.length).toBeGreaterThan(0);
      provider.facts.forEach((f, i) => expectNoProblems(factDefinitionProblems(f, `facts[${i}]`)));
      const ids = provider.facts.map((f) => f.id);
      expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    });

    it('provides only the facts it declares, of the declared type, and the same values twice', async () => {
      const { provider, pr } = await factory();
      const into = new Map<string, unknown>();
      await provider.provide(pr, PRINCIPAL, into);
      const declared = new Set(provider.facts.map((f) => f.id));
      for (const id of into.keys()) expect(declared.has(id), `provided "${id}" without declaring it`).toBe(true);
      for (const f of provider.facts) {
        if (!into.has(f.id)) continue;
        const v = into.get(f.id);
        if (v === 'unknown') continue;
        const ok = {
          bool: typeof v === 'boolean', int: Number.isInteger(v), duration: typeof v === 'number', ratio: typeof v === 'number',
          enum: typeof v === 'string' && (f.enumValues ?? []).includes(v), string: typeof v === 'string', 'string[]': Array.isArray(v),
          ref: typeof v === 'string', 'ref[]': Array.isArray(v), 'file-list': Array.isArray(v),
        }[f.type];
        expect(ok, `${f.id} is a ${f.type}, got ${JSON.stringify(v)}`).toBe(true);
      }
      const again = new Map<string, unknown>();
      await provider.provide(pr, PRINCIPAL, again);
      expect([...again]).toEqual([...into]);
    });
  });
}

export interface OperatorUnderTest {
  operator: CriteriaOperator;
  /** A compile value the operator accepts, and fact values to try it on, as { value, fact, expect }. */
  cases: readonly { value: unknown; fact: unknown; expect: boolean }[];
}

export function criteriaOperatorContract(name: string, factory: () => OperatorUnderTest | Promise<OperatorUnderTest>): void {
  describe(`CriteriaOperator contract: ${name}`, () => {
    it('registers at the host contract version', async () => {
      expectRegistersAtHostVersion((await factory()).operator, 'criteria-operator', EXTENSION_CONTRACT_VERSION);
    });

    it('names itself, the fact types it applies to, and an explanation template', async () => {
      expectNoProblems(operatorProblems((await factory()).operator));
    });

    it('compiles a value into a test that answers true or false for the cases', async () => {
      const { operator, cases } = await factory();
      expect(cases.length).toBeGreaterThan(0);
      for (const c of cases) expect(operator.compile(c.value)(c.fact), `${operator.op}(${JSON.stringify(c.value)}) on ${JSON.stringify(c.fact)}`).toBe(c.expect);
    });

    it('answers unknown, never true, for a fact it cannot see (three-valued logic)', async () => {
      const { operator, cases } = await factory();
      const test = operator.compile(cases[0]?.value);
      const answer = test('unknown');
      expect(isTri(answer)).toBe(true);
      expect(answer).toBe('unknown');
    });
  });
}

export function systemAlertSourceContract(name: string, factory: () => SystemAlertSource | Promise<SystemAlertSource>): void {
  describe(`SystemAlertSource contract: ${name}`, () => {
    it('registers at the host contract version', async () => {
      expectRegistersAtHostVersion(await factory(), 'system-alert-source', EXTENSION_CONTRACT_VERSION);
    });

    it('reports alerts with an id, an urgency from now, today or soon, and a reason', async () => {
      expectNoProblems(alertProblems(await (await factory()).alerts(1_700_000_000_000)));
    });
  });
}

export interface CriterionKindsUnderTest {
  /** Criteria that must pass, with at least one urgency and one auto-review. */
  valid: readonly unknown[];
  /** Criteria that must be refused, with the words the refusal must contain. */
  invalid: readonly { name: string; criterion: unknown; problem: RegExp }[];
}

/** The data kinds `urgency` and `auto-review`: the envelope and the safety rules every criterion in a pack must satisfy. */
export function criterionKindsContract(name: string, factory: () => CriterionKindsUnderTest | Promise<CriterionKindsUnderTest>): void {
  describe(`Criterion data kinds contract: ${name}`, () => {
    it('accepts every valid criterion, covering the urgency and auto-review kinds', async () => {
      const { valid } = await factory();
      const kinds = valid.map((c) => (c as { kind?: string }).kind);
      expect(kinds).toEqual(expect.arrayContaining(['urgency', 'auto-review']));
      for (const c of valid) expectNoProblems(criterionProblems(c).map((p) => `${(c as { id?: string }).id ?? '?'}: ${p}`));
    });

    it('refuses every invalid criterion with the reason', async () => {
      const { invalid } = await factory();
      for (const { name: what, criterion, problem } of invalid) {
        const problems = criterionProblems(criterion);
        expect(problems.length, `${what} was accepted`).toBeGreaterThan(0);
        expect(problems.join('\n'), what).toMatch(problem);
      }
    });
  });
}
