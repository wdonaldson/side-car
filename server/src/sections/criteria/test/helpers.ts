import type { Criterion, FactSnapshot, ScopeRef } from '@prdash/contracts';

export const GLOBAL: ScopeRef = { level: 'global', key: 'global' };

/** A criterion with the boilerplate filled in. */
export function criterion(when: unknown, over: Partial<Record<string, unknown>> = {}): Criterion {
  return { schemaVersion: '1.0.0', id: 'view.sample', kind: 'view', version: 1, label: 'Sample', enabled: true, when, then: { section: 'my-queue' }, ...over } as unknown as Criterion;
}

/** A snapshot over a plain map: an id that is missing answers `unknown`, as a fact no provider fills does. */
export function snap(facts: Record<string, unknown>): Pick<FactSnapshot, 'get'> {
  return { get: (id) => (id in facts ? facts[id] : 'unknown') };
}

/** A small seeded generator, so a property test is the same on every run. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
