/* eslint-disable @typescript-eslint/no-explicit-any */
import type { SourceRef } from '@prdash/contracts';
import { Secret, createLoggerFactory, memoryDestination } from '@prdash/core';
import { createMockAdo, type MockAdo } from '@prdash/mock-ado';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAdoConnector, createGithubConnector } from '../src/sections/connectors/index.js';
import type { PrKey, Principal, ScopeRef, Ulid } from '@prdash/contracts';
import { createCriteriaEngine } from '../src/sections/criteria/index.js';
import { createContentFactProvider, createFileFactProvider, createManifestBlobs, type PrBlobs } from '../src/sections/facts/index.js';
import {
  createSqliteInvolvementStore, createSqlitePullRequestStore, createSqliteSourceIdentityStore, createSqliteSourceStore, createSqliteSyncStateStore, createUnitOfWork, openMemoryStorage, registerStorageRepositories, type Db,
} from '../src/sections/storage/index.js';
import { adoPlatform, createCycle, createPrCache, createSourcesService, githubPlatform, type PrCache } from '../src/sections/sync/index.js';

// F17 T013 (AC-F17-4.1): the content check's blob reader over the real connectors, cycle and cache, against the mock GitHub and the
// mock Azure DevOps in the `content-check` scenario: one PR for each kind of flag T014 raises, and a clean one. Only manifest,
// lockfile and CI configuration blobs are asked for, by both connectors, once per head commit.

const OWNER = 'owner-1';
const T0 = Date.UTC(2026, 2, 2, 10);

let github: MockGithub;
let ado: MockAdo;
let db: Db;

beforeEach(async () => {
  const scenario = JSON.parse(JSON.stringify(loadScenario('content-check'))) as any;
  github = await createMockGithub({ scenario, logDestination: memoryDestination() });
  ado = await createMockAdo({ scenario, flavor: 'services', logDestination: memoryDestination() });
  db = openMemoryStorage();
});
afterEach(async () => {
  await github.close();
  await ado.close();
  db.close();
});

interface Rig { cache: PrCache; blobs: ReturnType<typeof createManifestBlobs>; asked: { platform: string; ref: string; path: string }[]; keys: Map<string, string> }

async function connect(): Promise<Rig> {
  let n = 0;
  const ulid = (): never => `ULID${String(++n).padStart(8, '0')}` as never;
  const registry = createUnitOfWork(db);
  registerStorageRepositories(registry, { now: () => T0, ulid, localDay: () => '2026-03-02' });
  const logs = createLoggerFactory({ destination: memoryDestination(), level: 'debug' });
  const gh = createGithubConnector({ logs });
  const az = createAdoConnector({ logs });
  const connectors = { list: () => [gh, az] };
  const token = (src: { sourceId: string }) => ({ getToken: () => Promise.resolve(new Secret(src.sourceId.startsWith('ado:') ? 'mock-ado-pat-tomas' : 'mock-token-priya')) });
  const credentials = { tokenSource: token };
  const sources = createSqliteSourceStore({ db });
  const identities = createSqliteSourceIdentityStore({ db });
  const service = createSourcesService({ stores: { sources, identities }, unitOfWork: registry.forSection('sync'), connectors, platforms: [githubPlatform, adoPlatform], credentials, ownerId: OWNER, now: () => T0 });
  const cache = createPrCache({ unitOfWork: registry.unitOfWork(), stores: { pullRequests: createSqlitePullRequestStore({ db, now: () => T0 }), involvement: createSqliteInvolvementStore({ db }) }, now: () => T0 });
  const cycle = createCycle({
    stores: { sources, identities, state: createSqliteSyncStateStore({ db }) }, unitOfWork: registry.unitOfWork(), cache, connectors, credentials,
    excluded: () => Promise.resolve(false), reservePercent: () => Promise.resolve(5), now: () => T0, ulid,
  });
  const ghUrl = await github.listen(0);
  const azUrl = `${await ado.listen(0)}/contoso`;
  const ghSource = (await service.add({ platform: 'github', edition: 'ghes', url: ghUrl })).source;
  const azSource = (await service.add({ platform: 'ado', edition: 'ado-services', url: azUrl })).source;
  for (const id of [ghSource.id, azSource.id]) expect((await cycle.run(id, { trigger: 'manual', signal: new AbortController().signal })).state).toBe('ok');

  const asked: Rig['asked'] = [];
  const readers = new Map<string, ReturnType<typeof gh.create>['reads']>();
  const ref = (s: typeof ghSource, edition: string): SourceRef => ({ sourceId: s.id, baseUrl: s.baseUrl, edition });
  const wrap = (platform: string, reads: ReturnType<typeof gh.create>['reads']) => ({
    rateBudget: () => reads.rateBudget(),
    getFileContent: (repo: string, r: string, path: string) => {
      asked.push({ platform, ref: r, path });
      return reads.getFileContent(repo, r, path);
    },
  });
  readers.set(ghSource.id, wrap('github', gh.create(ref(ghSource, 'ghes'), token(ref(ghSource, 'ghes'))).reads) as never);
  readers.set(azSource.id, wrap('ado', az.create(ref(azSource, 'ado-services'), token(ref(azSource, 'ado-services'))).reads) as never);
  const blobs = createManifestBlobs({ prs: cache, reader: (id) => readers.get(id) as never, belowReserve: (b) => b.limit !== undefined && (b.remaining / b.limit) * 100 < 5 });
  const keys = new Map<string, string>();
  for (const p of await cache.list({ state: 'open' })) keys.set(`${p.prKey.startsWith('gh:') ? 'github' : 'ado'}#${p.number}`, p.prKey);
  return { cache, blobs, asked, keys };
}

async function blobsOf(rig: Rig, platform: 'github' | 'ado', number: number): Promise<PrBlobs> {
  const key = rig.keys.get(`${platform}#${number}`);
  if (key === undefined) throw new Error(`no ${platform} PR #${number} in the cache`);
  const out = await rig.blobs.read(key as never);
  if (out === undefined) throw new Error('not cached');
  return out;
}
const textOf = (b: { state: string; text?: string }): string | undefined => (b.state === 'text' ? b.text : undefined);

// platform, PR number (GitHub number or Azure DevOps id), the flag it stands for, the files that are read for it.
const CASES = [
  ['install script', 301, 3001, ['package.json']],
  ['lockfile without manifest', 302, 3002, ['package-lock.json']],
  ['new binary', 303, 3003, []],
  ['generated and vendored code', 304, 3004, []],
  ['CI permissions', 305, 3005, ['.github/workflows/ci.yml', 'azure-pipelines.yml']],
  ['secret-like string', 306, 3006, ['.github/workflows/deploy.yml', 'azure-pipelines.deploy.yml']],
  ['a clean PR', 307, 3007, []],
] as const;

describe.each(['github', 'ado'] as const)('the content check blobs on %s', (platform) => {
  it.each(CASES)('%s: reads only what the PR changes of manifests, lockfiles and CI config, at the head and at the base', async (_flag, gh, az, paths) => {
    const rig = await connect();
    const number = platform === 'github' ? gh : az;
    const out = await blobsOf(rig, platform, number);
    expect(out.complete).toBe(true);
    const read = out.files.map((f) => f.path).sort();
    expect(read).toEqual(paths.filter((p) => (platform === 'github' ? !p.startsWith('azure') : !p.startsWith('.github'))).sort());
    // Everything asked of the platform was one of those files; nothing else about the PR's code was read.
    for (const a of rig.asked.filter((x) => x.platform === platform)) expect(read.some((p) => a.path === p), a.path).toBe(true);
  });

  it('gives the install script at the head and the manifest as it was at the base', async () => {
    const rig = await connect();
    const out = await blobsOf(rig, platform, platform === 'github' ? 301 : 3001);
    const pkg = out.files.find((f) => f.path === 'package.json');
    expect(pkg).toBeDefined();
    expect(textOf(pkg?.head as never)).toContain('"postinstall": "node scripts/setup.js"');
    expect(textOf(pkg?.base as never)).not.toContain('postinstall');
    expect(textOf(pkg?.base as never)).toContain('"left-pad"');
  });

  it('gives a lockfile at the head only, and a CI config at both ends', async () => {
    const rig = await connect();
    const lock = (await blobsOf(rig, platform, platform === 'github' ? 302 : 3002)).files[0];
    expect(lock?.kind).toBe('lockfile');
    expect(textOf(lock?.head as never)).toContain('1.3.1');
    expect(lock?.base).toEqual({ state: 'skipped' });
    const ci = (await blobsOf(rig, platform, platform === 'github' ? 305 : 3005)).files[0];
    expect(textOf(ci?.head as never)).toMatch(platform === 'github' ? /pull_request_target/ : /production-secrets/);
    expect(textOf(ci?.base as never)).toMatch(platform === 'github' ? /contents: read/ : /npm ci/);
  });

  it('gives a file the PR adds with no base, and reads each blob once per head commit', async () => {
    const rig = await connect();
    const number = platform === 'github' ? 306 : 3006;
    const out = await blobsOf(rig, platform, number);
    expect(out.files).toHaveLength(1);
    expect(out.files[0]?.base).toEqual({ state: 'absent' });
    expect(textOf(out.files[0]?.head as never)).toContain('DEPLOY_API_KEY');
    const before = rig.asked.length;
    await blobsOf(rig, platform, number);
    expect(rig.asked.length).toBe(before);
  });
});

// F17 T014 (AC-F17-2.1, AC-F17-4.1): the same PRs through the fact providers and the criteria engine, as the queue will read them.
const GLOBAL: ScopeRef = { level: 'global', key: 'global' };
const PRINCIPAL: Principal = { id: '01KITKITKITKITKITKITKITKIT' as Ulid, kind: 'local' };

describe.each(['github', 'ado'] as const)('the content facts through the engine on %s', (platform) => {
  async function facts(number: number) {
    const rig = await connect();
    const engine = createCriteriaEngine({ providers: [createFileFactProvider({ prs: rig.cache }), createContentFactProvider({ prs: rig.cache, blobs: rig.blobs })] });
    const key = rig.keys.get(`${platform}#${number}`);
    if (key === undefined) throw new Error('no such PR');
    const s = await engine.buildSnapshot(key as PrKey, PRINCIPAL, GLOBAL, T0);
    return (id: string): unknown => s.get(id);
  }
  const n = (gh: number): number => (platform === 'github' ? gh : gh + 2700);

  it.each([
    ['an install script', 301, { 'content.newInstallScripts': true, 'content.newDependencies': 1, 'content.ciConfigChanged': false, 'content.flags': ['install-script'] }],
    ['a lockfile without a manifest', 302, { 'content.newInstallScripts': false, 'content.newDependencies': 0, 'content.flags': ['lockfile-without-manifest'] }],
    ['a new binary', 303, { 'content.flags': ['binary'] }],
    ['vendored and generated code', 304, { 'content.flags': ['generated'] }],
    ['a CI permission change', 305, { 'content.ciConfigChanged': true, 'content.flags': ['ci-config'] }],
    ['a secret-like value', 306, { 'content.flags': ['ci-config', 'secret-like'] }],
    ['a clean PR', 307, { 'content.newInstallScripts': false, 'content.newDependencies': 0, 'content.ciConfigChanged': false, 'content.flags': [] }],
  ] as const)('%s: the facts the engine reads', async (_what, gh, want) => {
    const get = await facts(n(gh));
    for (const [id, value] of Object.entries(want)) expect(get(id), id).toEqual(value);
  });

  it('answers a PR that is not in the cache with unknown, not with "no flags"', async () => {
    const rig = await connect();
    const engine = createCriteriaEngine({ providers: [createFileFactProvider({ prs: rig.cache }), createContentFactProvider({ prs: rig.cache, blobs: rig.blobs })] });
    const s = await engine.buildSnapshot('gh:nowhere.example/acme/none#1' as PrKey, PRINCIPAL, GLOBAL, T0);
    for (const id of ['files', 'content.flags', 'content.newDependencies', 'content.newInstallScripts', 'content.ciConfigChanged']) expect(s.get(id), id).toBe('unknown');
  });
});
