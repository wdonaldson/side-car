// Shared by the contract test kits (*.kit.ts). Imported only by kits and tests, never by the barrel.

import { createRegistry, redactString, type Registrable } from '@prdash/core';
import { expect } from 'vitest';

/** An extension must register cleanly at the host's contract version: right contract, id and version. */
export function expectRegistersAtHostVersion(ext: Registrable, contract: string, hostVersion: string): void {
  expect(ext.id, 'id').toMatch(/\S/);
  expect(ext.contract).toBe(contract);
  expect(() => createRegistry({ contract, hostVersion }).register(ext)).not.toThrow();
}

export const isAsyncIterable = (v: unknown): v is AsyncIterable<unknown> =>
  typeof v === 'object' && v !== null && typeof (v as Record<symbol, unknown>)[Symbol.asyncIterator] === 'function';

export async function collect<T>(it: AsyncIterable<T>, max = 1000): Promise<T[]> {
  const out: T[] = [];
  for await (const item of it) {
    out.push(item);
    if (out.length >= max) break;
  }
  return out;
}

/** What is wrong with an engine's canary report, in the words a failing kit prints; empty when it is well formed. */
export function canaryReportProblems(r: { passed?: unknown; checks?: unknown }): string[] {
  const problems: string[] = [];
  if (typeof r.passed !== 'boolean') problems.push('`passed` must be a boolean');
  if (!Array.isArray(r.checks)) return [...problems, '`checks` must be an array'];
  const checks = r.checks as { name?: unknown; passed?: unknown; detail?: unknown }[];
  for (const [i, c] of checks.entries()) {
    if (typeof c.name !== 'string' || c.name.trim() === '') problems.push(`check ${i} has no name`);
    if (typeof c.passed !== 'boolean') problems.push(`check ${i} (${String(c.name)}): \`passed\` must be a boolean`);
    if (typeof c.detail !== 'string') problems.push(`check ${i} (${String(c.name)}): \`detail\` must be a string`);
    else if (redactString(c.detail) !== c.detail) problems.push(`check ${i} (${String(c.name)}): detail holds a token-shaped value`);
  }
  const names = checks.map((c) => c.name);
  if (new Set(names).size !== names.length) problems.push('check names must be unique');
  if (checks.length > 0 && typeof r.passed === 'boolean' && r.passed !== checks.every((c) => c.passed === true)) {
    problems.push('`passed` must equal "every check passed"');
  }
  return problems;
}
