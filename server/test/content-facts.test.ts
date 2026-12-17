import type { PrKey, Principal, Ulid } from '@prdash/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { GLOBAL } from '../src/sections/settings/index.js';
import { MOCK_TOKEN, startRealStack, type RealStack } from './support/real-stack.js';

// F17 T040 (AC-F17-2.1, AC-F17-4.1): the criteria engine of the real service has the file and content fact providers, composed with
// the PR cache, the source's connector and the credentials section's token source. A real service and worker over the mock GitHub in
// the `content-check` scenario: the worker syncs, and the engine reads the facts of the cached PRs, reading the manifest blobs through
// the connector. A PR that adds an install script says so with its flag; a PR whose blobs cannot be read says `unknown`, never false.

const NOW = Date.parse('2026-03-07T15:00:00Z');
const OWNER: Principal = { id: 'owner-1' as Ulid, kind: 'local' };
let stack: RealStack | undefined;
afterEach(async () => {
  await stack?.stop();
  stack = undefined;
});

const keyOf = async (s: RealStack, number: number): Promise<PrKey> => {
  const all = await s.api.queue({ view: 'all', limit: '500' });
  const found = all.items.find((i) => i.number === number);
  if (found === undefined) throw new Error(`PR ${number} did not sync`);
  return found.prKey as PrKey;
};

describe('the product\'s criteria engine and its fact providers', () => {
  it('has the file and content facts available, and reads an install script from a real sync @AC-F17-4.1', async () => {
    stack = await startRealStack({ launchToken: 'content-facts-launch-token', scenario: 'content-check' });
    const { engine } = stack;
    for (const id of ['files', 'file.kind', 'content.flags', 'content.newInstallScripts', 'content.newDependencies', 'content.ciConfigChanged']) expect(engine.unavailable().has(id), id).toBe(false);
    const facts = await engine.buildSnapshot(await keyOf(stack, 301), OWNER, GLOBAL, NOW);
    expect(facts.get('content.newInstallScripts')).toBe(true);
    expect(facts.get('content.newDependencies')).toBe(1);
    expect(facts.get('content.flags')).toEqual(['install-script']);
    const clean = await engine.buildSnapshot(await keyOf(stack, 307), OWNER, GLOBAL, NOW);
    expect([clean.get('content.newInstallScripts'), clean.get('content.ciConfigChanged'), clean.get('content.flags')]).toEqual([false, false, []]);
    // The facts are derived from the cached PR through the connector: the lockfile PR and the CI PR give their own flags.
    expect((await engine.buildSnapshot(await keyOf(stack, 302), OWNER, GLOBAL, NOW)).get('content.flags')).toEqual(['lockfile-without-manifest']);
    expect((await engine.buildSnapshot(await keyOf(stack, 305), OWNER, GLOBAL, NOW)).get('content.ciConfigChanged')).toBe(true);
  });

  it('uses the credential in force: replacing it in the running service changes what the content check reads with @AC-F17-4.1', async () => {
    stack = await startRealStack({ launchToken: 'content-facts-launch-token', scenario: 'content-check' });
    const { engine } = stack;
    // One PR is read with the first credential, so the service holds reads for the source.
    expect((await engine.buildSnapshot(await keyOf(stack, 302), OWNER, GLOBAL, NOW)).get('content.flags')).toEqual(['lockfile-without-manifest']);
    // The credential is replaced by one the platform does not accept: a PR not read yet cannot be, and says unknown, never "no flags".
    await stack.replaceCredential('mock-token-not-known');
    const refused = await engine.buildSnapshot(await keyOf(stack, 301), OWNER, GLOBAL, NOW);
    expect([refused.get('content.newInstallScripts'), refused.get('content.flags')]).toEqual(['unknown', 'unknown']);
    // And replaced again by a good one, with no restart: the next read uses it.
    await stack.replaceCredential(MOCK_TOKEN);
    expect((await engine.buildSnapshot(await keyOf(stack, 301), OWNER, GLOBAL, NOW)).get('content.newInstallScripts')).toBe(true);
  });

  it('says unknown, never false, for a PR the cache does not hold @AC-F17-4.1', async () => {
    stack = await startRealStack({ launchToken: 'content-facts-launch-token', scenario: 'content-check' });
    const s = await stack.engine.buildSnapshot('gh:nowhere.example/acme/none#1' as PrKey, OWNER, GLOBAL, NOW);
    for (const id of ['files', 'content.flags', 'content.newInstallScripts', 'content.ciConfigChanged']) expect(s.get(id), id).toBe('unknown');
  });
});
