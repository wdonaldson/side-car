// Shared by the contract test kits (*.kit.ts). Imported only by kits and tests, never by the barrel.

import { createRegistry, type Registrable } from '@prdash/core';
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
