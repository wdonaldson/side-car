import type { ScopeRef } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';
import { createKeyScopeTree } from '../adapters/key-scope-tree.js';

// Until the sync section's `scope_node` table exists, the scope tree is read off the natural key: a repo's key extends its
// org's, which extends its source's (`gh:github.com` > `gh:github.com/acme` > `gh:github.com/acme/api`).

const tree = createKeyScopeTree();
const keys = async (s: ScopeRef): Promise<string[]> => (await tree.path(s)).map((x) => `${x.level}:${x.key}`);

describe('the key-derived scope tree', () => {
  it('walks a repo up through its org and source to Global, nearest first', async () => {
    expect(await keys({ level: 'repo', key: 'gh:github.com/acme/api' })).toEqual(['repo:gh:github.com/acme/api', 'org:gh:github.com/acme', 'source:gh:github.com', 'global:global']);
  });

  it('puts every middle level of an Azure DevOps repo at org (organisation, then project)', async () => {
    expect(await keys({ level: 'repo', key: 'ado:dev.azure.com/contoso/shop/web' })).toEqual([
      'repo:ado:dev.azure.com/contoso/shop/web', 'org:ado:dev.azure.com/contoso/shop', 'org:ado:dev.azure.com/contoso', 'source:ado:dev.azure.com', 'global:global',
    ]);
  });

  it('starts an org or source scope where it is', async () => {
    expect(await keys({ level: 'org', key: 'gh:github.com/acme' })).toEqual(['org:gh:github.com/acme', 'source:gh:github.com', 'global:global']);
    expect(await keys({ level: 'source', key: 'gh:github.com' })).toEqual(['source:gh:github.com', 'global:global']);
    expect(await keys({ level: 'global', key: 'global' })).toEqual(['global:global']);
  });

  it('takes a key with no source part as a direct child of Global', async () => {
    expect(await keys({ level: 'repo', key: 'acme/api' })).toEqual(['repo:acme/api', 'org:acme', 'global:global']);
  });
});
