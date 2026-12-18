import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Criterion } from '@prdash/contracts';
import { FOCUS_REASON_IDS } from '@prdash/shared';
import { describe, expect, it } from 'vitest';
import { FACT_CATALOGUE, factsUsed, validateCriterion } from '../../criteria/index.js';
import { FOCUS_REASONS } from '../domain/reasons/index.js';

// T006, AC-F03-1.1 and 6.8: the starter `focus.*` criteria in the built-in pack, so Focus has content in real data and in sample data.
// Membership is data (F17); these checks hold the data to the schema, the fact catalogue and the quarantine of `ai.*`.
// `view.focus.yours-sla` is not here yet: it reads `reviews.byOthers`, which the catalogue does not have (DEP-1, F17 adds it).

const pack = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../../packs/builtin.json', import.meta.url)), 'utf8')) as { criteria: Criterion[] };
const focus = pack.criteria.filter((c) => c.id.startsWith('view.focus.'));
const sectionOf = (c: Criterion): string => String((c.then as Record<string, unknown>)['section']);
const catalogued = new Set(FACT_CATALOGUE.map((f) => f.id));

describe('the built-in focus.* criteria @AC-F03-1.1', () => {
  it('give each of the five reasons at least one criterion, in the reasons own order', () => {
    expect(new Set(focus.map(sectionOf))).toEqual(new Set(FOCUS_REASON_IDS.map((id) => `focus.${id}`)));
    for (const reason of FOCUS_REASONS) {
      const mine = focus.filter((c) => sectionOf(c) === `focus.${reason.reasonId}`);
      expect(mine.length, reason.reasonId).toBeGreaterThan(0);
      for (const c of mine) expect((c.then as Record<string, unknown>)['order'], c.id).toBe(reason.order);
    }
  });

  it('each validates, is enabled, and reads only catalogued facts', () => {
    expect(focus.length).toBeGreaterThanOrEqual(9);
    for (const c of focus) {
      expect(validateCriterion(c), c.id).toEqual([]);
      expect(c.enabled, c.id).toBe(true);
      expect(factsUsed(c).filter((f) => !catalogued.has(f)), c.id).toEqual([]);
    }
  });

  it('carry no ai.* fact outside focus.raised (the AI never decides the other reasons) @AC-F03-6.8', () => {
    for (const c of focus) {
      const ai = factsUsed(c).filter((f) => f.startsWith('ai.'));
      expect(ai.length === 0 || c.id === 'view.focus.raised', c.id).toBe(true);
    }
  });

  it('every reason except "mentioned" leaves out the viewer\'s own PR, or is about it', () => {
    for (const c of focus) {
      const reads = factsUsed(c);
      if (sectionOf(c) === 'focus.mentioned') continue;
      expect(reads.includes('author.isViewer'), c.id).toBe(true);
    }
  });
});
