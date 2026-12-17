import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sourceConnectorContract } from '@prdash/contracts/kits/source-connector';
import { Secret } from '@prdash/core';
import { describe, expect, it } from 'vitest';
import { parsePullRequestDetail } from '../src/sections/connectors/index.js';
import { createRegistrations } from '../src/registrations.js';
import { FAKE_CONNECTOR_ID, createFakePlatform } from './fakes/fake-connector/fake-connector.js';
import { FAKE_PRS, FAKE_SOURCE, scopeOf } from './fakes/fake-connector/fixtures.js';
import { registerFakePlatform } from './fakes/fake-connector/registration.js';

// The fake platform (AC-F00-2.2, T030): a connector in the test tree, held to the same contract kit as GitHub and Azure
// DevOps, registered from a test registration, with nothing outside it changed. The last half of the AC, that its PRs
// show in the Full queue and Focus, needs sync, ranking and those screens (F01 to F03); see the PR.

sourceConnectorContract('fake platform', () => createFakePlatform());

const tokens = { getToken: () => Promise.resolve(new Secret('canary-token-do-not-use-0000')) };
const collect = async <T>(it: AsyncIterable<T>): Promise<T[]> => {
  const out: T[] = [];
  for await (const v of it) out.push(v);
  return out;
};

describe('the fake platform registered from a test registration', () => {
  it('joins the same registry the product builds, beside whatever is registered there', async () => {
    const { connectors, settingKeys } = await createRegistrations({});
    const before = connectors.list().length;
    const registered = registerFakePlatform(connectors, settingKeys);
    expect(connectors.get(FAKE_CONNECTOR_ID)).toBe(registered);
    expect(connectors.list()).toHaveLength(before + 1);
    expect(() => registerFakePlatform(connectors, settingKeys)).toThrow(/already|duplicate/i); // one id, one registration
  });

  it('serves every one of its pull requests through the registry as a valid neutral PR, with why the user is involved', async () => {
    const { connectors, settingKeys } = await createRegistrations({});
    registerFakePlatform(connectors, settingKeys);
    const fake = connectors.get(FAKE_CONNECTOR_ID);
    if (fake === undefined) throw new Error('the fake platform is not registered');
    const { reads } = fake.create(FAKE_SOURCE, tokens);

    const scopes = (await collect(reads.discover(FAKE_SOURCE))).filter((s) => s.level === 'repo').map((s) => s.naturalKey);
    expect(scopes.sort()).toEqual([scopeOf('acme/api'), scopeOf('acme/web')]);

    const hits = await collect(reads.involvement(FAKE_SOURCE, scopes, new AbortController().signal));
    expect(hits.map((h) => h.prKey).sort()).toEqual(FAKE_PRS.map((p) => p.detail.prKey).sort());
    expect(hits.find((h) => h.prKey === FAKE_PRS[0]?.detail.prKey)?.reasons).toEqual(['review-requested']);
    for (const hit of hits) {
      const detail = await reads.getPrDetail(hit.prKey);
      expect(() => parsePullRequestDetail(detail), hit.prKey).not.toThrow();
    }
  });

  it('reads only the scopes it is given', async () => {
    const { reads } = createFakePlatform().connector.create(FAKE_SOURCE, tokens);
    const hits = await collect(reads.involvement(FAKE_SOURCE, [scopeOf('acme/web')], new AbortController().signal));
    expect(hits.map((h) => h.prKey)).toEqual(FAKE_PRS.filter((p) => p.detail.repo === 'acme/web').map((p) => p.detail.prKey));
  });
});

describe('no code outside the connector and its registration knows the fake platform', () => {
  const repo = fileURLToPath(new URL('../../', import.meta.url));
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (name === 'node_modules' || name === 'dist') return [];
      return statSync(path).isDirectory() ? walk(path) : /\.(ts|tsx|json)$/.test(name) ? [path] : [];
    });

  it('names it nowhere in the product source or the shipped registration file', () => {
    const roots = ['server/src', 'web/src', 'packages/core/src', 'packages/contracts/src', 'packages/shared/src'];
    const mentions = roots
      .flatMap((r) => walk(join(repo, r)))
      .filter((f) => /fake-connector|registerFakePlatform|createFakePlatform/.test(readFileSync(f, 'utf8')))
      .map((f) => relative(repo, f));
    expect(mentions).toEqual([]);
  });
});
