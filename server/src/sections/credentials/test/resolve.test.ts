import { describe, expect, it } from 'vitest';
import { resolve, scopeChain } from '../domain/resolve.js';

// F12 T002 (AC-F12-3.1): a scope with no credential inherits the next one up, and a deeper one never changes a shallower one.

const ref = (scopeRef: string, purpose: 'api' | 'git', name: string) => ({ scopeRef, purpose, name });
const refs = [
  ref('gh:github.com', 'api', 'source pat'),
  ref('gh:github.com', 'git', 'source ssh'),
  ref('gh:github.com/contoso', 'api', 'contoso pat'),
  ref('gh:github.com/contoso/api', 'api', 'repo pat'),
];

describe('scope chain', () => {
  it('runs from the key up to the source', () => {
    expect(scopeChain('gh:github.com/contoso/api')).toEqual(['gh:github.com/contoso/api', 'gh:github.com/contoso', 'gh:github.com']);
    expect(scopeChain('ado:dev.azure.com/contoso/Payments/ledger')).toEqual([
      'ado:dev.azure.com/contoso/Payments/ledger',
      'ado:dev.azure.com/contoso/Payments',
      'ado:dev.azure.com/contoso',
      'ado:dev.azure.com',
    ]);
    expect(scopeChain('gh:github.com')).toEqual(['gh:github.com']);
    expect(scopeChain('gh:ghe.example.com:8443/acme')).toEqual(['gh:ghe.example.com:8443/acme', 'gh:ghe.example.com:8443']);
  });
});

describe('resolve', () => {
  it('takes the most specific reference for the purpose, and says where it came from', () => {
    expect(resolve(refs, scopeChain('gh:github.com/contoso/api'), 'api')).toMatchObject({ ref: { name: 'repo pat' }, from: 'gh:github.com/contoso/api', inherited: false });
    expect(resolve(refs, scopeChain('gh:github.com/contoso/web'), 'api')).toMatchObject({ ref: { name: 'contoso pat' }, from: 'gh:github.com/contoso', inherited: true });
    expect(resolve(refs, scopeChain('gh:github.com/fabrikam/web'), 'api')).toMatchObject({ ref: { name: 'source pat' }, from: 'gh:github.com', inherited: true });
  });

  it('keeps the purposes apart: an api reference never answers for git', () => {
    expect(resolve(refs, scopeChain('gh:github.com/contoso/api'), 'git')).toMatchObject({ ref: { name: 'source ssh' }, from: 'gh:github.com', inherited: true });
  });

  it('never lets a deeper reference change a shallower scope (AC-F12-3.1)', () => {
    expect(resolve(refs, scopeChain('gh:github.com/contoso'), 'api')?.ref.name).toBe('contoso pat');
    expect(resolve(refs, scopeChain('gh:github.com'), 'api')?.ref.name).toBe('source pat');
  });

  it('finds nothing when no scope on the chain has one', () => {
    expect(resolve([], scopeChain('gh:github.com/contoso'), 'api')).toBeUndefined();
    expect(resolve(refs, scopeChain('ado:dev.azure.com/contoso'), 'api')).toBeUndefined();
  });
});
