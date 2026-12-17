// Which credential applies at a scope (F12 plan D5, AC-F12-3.1). The caller builds the chain of scope keys from the most
// specific to the source, so this section does not need `settings`. A scope with no row inherits the next one; a row at a
// deeper scope never changes a shallower one.

import type { CredentialPurpose } from './kinds.js';

export interface Scoped {
  readonly scopeRef: string;
  readonly purpose: CredentialPurpose;
}

export interface Resolved<T extends Scoped> {
  readonly ref: T;
  /** The scope the reference belongs to; the chain's first key when it is the scope asked about, a later one when inherited. */
  readonly from: string;
  readonly inherited: boolean;
}

/** The first reference for `purpose` along `chain` (most specific first), or undefined when no scope has one. */
export function resolve<T extends Scoped>(refs: readonly T[], chain: readonly string[], purpose: CredentialPurpose): Resolved<T> | undefined {
  for (const [depth, key] of chain.entries()) {
    const ref = refs.find((r) => r.scopeRef === key && r.purpose === purpose);
    if (ref !== undefined) return { ref, from: key, inherited: depth > 0 };
  }
  return undefined;
}

/**
 * The chain for a scope key: the key itself, then each parent by dropping the last path segment, ending at the source
 * (`gh:github.com/contoso/api` gives itself, `gh:github.com/contoso`, `gh:github.com`). The keys are the ones `scope_node`
 * uses, so a repo, a project or organisation, and the source line up.
 */
export function scopeChain(key: string): readonly string[] {
  const colon = key.indexOf(':');
  const start = colon === -1 ? 0 : colon + 1;
  const chain: string[] = [];
  let current = key;
  for (;;) {
    chain.push(current);
    const slash = current.lastIndexOf('/');
    if (slash < start) break;
    current = current.slice(0, slash);
  }
  return chain;
}
