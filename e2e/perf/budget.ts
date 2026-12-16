import { readFileSync } from 'node:fs';

/** The numeric limit of a budget in docs/architecture/budgets.json, so the check and the published table cannot disagree. */
export function limitOf(id: string): number {
  const registry = JSON.parse(readFileSync(new URL('../../docs/architecture/budgets.json', import.meta.url), 'utf8')) as { budgets: { id: string; limit: number }[] };
  const budget = registry.budgets.find((b) => b.id === id);
  if (budget === undefined) throw new Error(`No budget "${id}" in docs/architecture/budgets.json`);
  return budget.limit;
}

export const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2;
};

export const percentile = (xs: readonly number[], p: number): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] as number;
};
