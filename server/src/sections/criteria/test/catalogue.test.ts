import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { factDefinitionProblems } from '@prdash/contracts/kits/extension-shapes';
import type { Criterion } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { FACT_CATALOGUE, catalogueIds, factDefinition, factsUsed, validateCriterion } from './internal.js';
import { renderCatalogueDoc } from '../domain/catalogue-doc.js';

// F17 T001: the fact catalogue. Every fact a criterion may read is defined once, and what the built-in pack reads is defined.

const root = (rel: string): string => fileURLToPath(new URL(`../../../../../${rel}`, import.meta.url));
const builtin = JSON.parse(readFileSync(root('packs/builtin.json'), 'utf8')) as { criteria: Criterion[] };

describe('the fact catalogue', () => {
  it('has well-formed definitions, each id once', () => {
    FACT_CATALOGUE.forEach((f, i) => expect(factDefinitionProblems(f, `facts[${i}]`)).toEqual([]));
    const ids = FACT_CATALOGUE.map((f) => f.id);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
  });

  it('defines every fact the built-in pack reads', () => {
    const read = new Set(builtin.criteria.flatMap((c) => factsUsed(c)));
    expect(read.size).toBeGreaterThanOrEqual(43);
    expect([...read].filter((id) => !catalogueIds().has(id))).toEqual([]);
  });

  it('lets every built-in criterion validate against it, with operators left to the registry', () => {
    const ops = new Set(['eq', 'in', 'lt', 'lte', 'gt', 'gte', 'between', 'containsAny', 'containsAll', 'isEmpty', 'count', 'glob']);
    const issues = builtin.criteria.flatMap((c) => validateCriterion(c, { facts: catalogueIds(), ops }));
    expect(issues).toEqual([]);
  });

  it('keeps ai facts at stratum 4 and in the ai origin, and only those', () => {
    for (const f of FACT_CATALOGUE) expect(f.origin === 'ai').toBe(f.id.startsWith('ai.'));
    for (const f of FACT_CATALOGUE.filter((x) => x.origin === 'ai')) expect(f.stratum).toBe(4);
  });

  it('gives a fact that a criterion defines a higher stratum than the facts the built-in criterion reads', () => {
    const defines: Record<string, string> = { 'risk.tier': 'risk-tier', 'fastPath.eligible': 'fast-path', 'author.type': 'agent-detector' };
    for (const [fact, kind] of Object.entries(defines)) {
      const reads = builtin.criteria.filter((c) => c.kind === kind).flatMap((c) => factsUsed(c));
      const own = factDefinition(fact)?.stratum ?? -1;
      for (const r of reads) {
        if (r === fact) continue;
        expect(factDefinition(r)?.stratum ?? 99, `${kind} reads ${r}`).toBeLessThanOrEqual(own);
      }
    }
  });

  it('marks the per-file facts, and only those, as read inside a file quantifier', () => {
    expect(FACT_CATALOGUE.filter((f) => f.perFile === true).map((f) => f.id)).toEqual(['file.kind', 'file.lines', 'file.path', 'file.status']);
  });

  it('names a fact a platform lacks: Azure DevOps work item priority is not on GitHub', () => {
    expect(factDefinition('workItem.priority')?.platforms).toEqual(['ado']);
  });

  it('is documented: docs/criteria-facts.md is what npm run gen:facts writes', () => {
    expect(readFileSync(root('docs/criteria-facts.md'), 'utf8')).toBe(renderCatalogueDoc());
  });
});
