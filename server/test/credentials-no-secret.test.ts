import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { TOKEN_PATTERNS, createLoggerFactory } from '@prdash/core';
import { createMockAdo, type MockAdo } from '@prdash/mock-ado';
import { createMockGithub, type MockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { mountRoutes } from '../src/api.js';
import { writeDiagnostics } from '../src/diag.js';
import { createRegistrations } from '../src/registrations.js';
import { createAdoConnector, createGithubConnector } from '../src/sections/connectors/index.js';
import {
  createCredentialsService, createFakeKeychain, createRunTool, createSourceCredentials, credentialHandlers, createKeychain, installAskpass, type CredentialsService,
} from '../src/sections/credentials/index.js';
import {
  MIGRATIONS, createSqliteCredentialStore, createSqliteInvolvementStore, createSqlitePullRequestStore, createSqliteSourceIdentityStore, createSqliteSourceStore, createSqliteSyncStateStore, createUnitOfWork,
  openStorage, registerStorageRepositories,
} from '../src/sections/storage/index.js';
import { logsDir } from '../src/sections/service/data-dir.js';
import { adoPlatform, createCycle, createPrCache, createSourcesService, githubPlatform, sourceHandlers } from '../src/sections/sync/index.js';

// F12 T015 (AC-F12-1.3, SC-F12-1): a canary. A recognisable fake token, token-shaped so the scanner knows it, is seeded into each
// kind of credential; then a credential is added, its status recorded, a source added and a sync cycle run, and every credentials
// and sources route called. The database file bytes, every log line, every response and every file the app wrote are scanned for
// the canary (as it is and base64-encoded, as a Basic header would carry it) and for anything that matches `TOKEN_PATTERNS`. A
// second assertion proves the mock saw the canary on an authenticated request, so the scan cannot pass by never using it.
// Test (T016) is exercised through its route, `POST /sources/test`, the route that handles the token most directly. The export is the
// diagnostics bundle (`prdash diag`, F13): it is built from the data folder after the run, and its files and archive are scanned too.
// Kinds: the three of v0.1 that name a place for the token (a file, a keychain item, a command-line login). `env` is out of v0.1
// (the owner's decision, spec.md), the GitHub App is deferred (T011), and the git kinds keep a key, not a token.

const T0 = Date.UTC(2026, 2, 2, 10);
/**
 * Recognisable, and what the mocks accept as a token (they take only `mock-...` values, so that no real token shape is ever valid
 * there): the canary can authenticate, which is what lets the test prove it was used.
 */
const GH_CANARY = `mock-canary-${'Qw7x'.repeat(8)}`;
const ADO_CANARY = `mock-ado-pat-canary-${'Zk3m'.repeat(8)}`;
/** What someone might paste into the form: a real token shape (a GitHub classic token), built at run time. The mock would not take it; the form must not either. */
const PASTED = `ghp_${'Qw7'.repeat(12)}`;

const dirs: string[] = [];
const closers: (() => unknown)[] = [];
afterEach(async () => {
  while (closers.length > 0) await closers.pop()?.();
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'prdash-canary-'));
  dirs.push(d);
  return d;
};

// ---- The scan ----------------------------------------------------------------------------------------------------------------

export interface Artifacts {
  [name: string]: string;
}

/** Every form the canary could take on the way through: as it is, and as a Basic or Bearer header value would carry it. */
function formsOf(canary: string): string[] {
  const b64 = (s: string): string => Buffer.from(s).toString('base64');
  return [canary, b64(canary), b64(`:${canary}`), b64(`x-access-token:${canary}`), b64(`prdash:${canary}`)];
}

/** Where any form of a canary, or anything shaped like a token, is. Says where and which, never the value. */
export function scanArtifacts(artifacts: Artifacts, canaries: readonly string[]): string[] {
  const found: string[] = [];
  for (const [name, text] of Object.entries(artifacts)) {
    for (const canary of canaries) for (const form of formsOf(canary)) if (text.includes(form)) found.push(`${name}: the canary (${form === canary ? 'raw' : 'encoded'})`);
    for (const { name: pattern, pattern: re } of TOKEN_PATTERNS) if (new RegExp(re.source, re.flags.replace('g', '')).test(text)) found.push(`${name}: a ${pattern} match`);
  }
  return found;
}

/** Every file the app wrote under its data folder, as text (a SQLite file's bytes read as latin1, so an ASCII token is found in the pages). */
function filesUnder(root: string, prefix = ''): Artifacts {
  const out: Artifacts = {};
  for (const entry of existsSync(root) ? readdirSync(root) : []) {
    const path = join(root, entry);
    if (statSync(path).isDirectory()) Object.assign(out, filesUnder(path, `${prefix}${entry}/`));
    else out[`file ${prefix}${entry}`] = readFileSync(path).toString('latin1');
  }
  return out;
}

describe('the scan itself', () => {
  it('finds the canary raw, encoded, and any token-shaped value, and says nothing of a clean artifact', () => {
    const b64 = Buffer.from(`:${ADO_CANARY}`).toString('base64');
    expect(scanArtifacts({ log: `x ${GH_CANARY} y` }, [GH_CANARY])).toEqual(['log: the canary (raw)']);
    expect(scanArtifacts({ log: `x ${PASTED} y` }, [PASTED])).toEqual(['log: the canary (raw)', 'log: a GitHub token match']);
    expect(scanArtifacts({ header: `Authorization: Basic ${b64}` }, [ADO_CANARY])).toContainEqual('header: the canary (encoded)');
    expect(scanArtifacts({ db: `a ${'a'.repeat(52)} b` }, [GH_CANARY])).toEqual(['db: a Azure DevOps PAT (52 characters) match']);
    expect(scanArtifacts({ clean: 'The credential "Contoso token file" is unavailable: the file is missing.' }, [GH_CANARY, ADO_CANARY])).toEqual([]);
  });
});

// ---- The run -----------------------------------------------------------------------------------------------------------------

type Platform = 'github' | 'ado';
interface Case {
  label: string;
  platform: Platform;
  kind: 'file' | 'keychain' | 'cli-login';
}

async function exercise(c: Case): Promise<{ artifacts: Artifacts; canary: string; mock: MockGithub | MockAdo; ok: boolean }> {
  const canary = c.platform === 'github' ? GH_CANARY : ADO_CANARY;
  const dataDir = tmp();
  const home = tmp();
  const scenario = JSON.parse(JSON.stringify(loadScenario('default'))) as { tokens: { value: string }[]; ado: { tokens: { value: string }[] } };
  const seeded = c.platform === 'github' ? scenario.tokens[0] : scenario.ado.tokens[0];
  if (seeded === undefined) throw new Error('the scenario has no token to seed');
  seeded.value = canary;

  // The platform: the mock with the canary as one of its tokens, so the credential can really authenticate.
  const written: string[] = [];
  const logs = createLoggerFactory({ destination: { write: (line: string) => void written.push(line) }, level: 'trace' });
  let mock: MockGithub | MockAdo;
  let url: string;
  if (c.platform === 'github') {
    const m = await createMockGithub({ scenario: scenario as never, logDestination: { write: () => undefined } });
    mock = m;
    url = await m.listen(0);
  } else {
    const m = await createMockAdo({ scenario: scenario as never, flavor: 'services', logDestination: { write: () => undefined } });
    mock = m;
    url = `${await m.listen(0)}/contoso`;
  }
  closers.push(() => mock.close());

  // The data folder: a real database file, migrated.
  const { db } = await openStorage({ dataDir, migrations: MIGRATIONS, appVersion: '0.0.1', now: () => T0 });
  closers.push(() => db.close());
  let n = 0;
  const ulid = (): never => `ULID${String(++n).padStart(8, '0')}` as never;
  const registry = createUnitOfWork(db);
  registerStorageRepositories(registry, { now: () => T0, ulid, localDay: () => '2026-03-02' });

  // Where the token is kept, by kind: a file the user manages, a keychain item, or a signed-in `gh`.
  const tokenFile = join(home, 'contoso.token');
  writeFileSync(tokenFile, `${canary}\n`, { mode: 0o600 });
  const gh = join(home, 'gh');
  writeFileSync(gh, `#!/usr/bin/env node\nprocess.stdout.write('${canary}\\n');\n`);
  chmodSync(gh, 0o755);
  mkdirSync(join(home, 'bin'));
  const run = createRunTool({ env: { PATH: process.env['PATH'] ?? '' }, toolPaths: { gh } });
  const service: CredentialsService = createCredentialsService({
    store: createSqliteCredentialStore(db), ownerId: 'owner-1', now: () => T0, ulid, home, run,
    keychain: c.kind === 'keychain' ? createFakeKeychain([{ item: { service: 'contoso-token' }, value: canary }]) : createKeychain({ platform: 'linux', run }),
    askpassPath: () => installAskpass(join(dataDir, 'run', 'askpass')),
    log: logs.log('prdash:credentials:service'),
  });
  const credentials = createSourceCredentials(service);
  const connectors = { list: () => [createGithubConnector({ logs }), createAdoConnector({ logs })] };
  const sourceStore = createSqliteSourceStore({ db });
  const identities = createSqliteSourceIdentityStore({ db });
  const sources = createSourcesService({
    stores: { sources: sourceStore, identities }, unitOfWork: registry.forSection('sync'), connectors, platforms: [githubPlatform, adoPlatform], credentials, credentialTesting: service, ownerId: 'owner-1', now: () => T0,
    log: logs.log('prdash:sync:sources'),
  });
  const cycle = createCycle({
    stores: { sources: sourceStore, identities, state: createSqliteSyncStateStore({ db }) }, unitOfWork: registry.unitOfWork(),
    cache: createPrCache({ unitOfWork: registry.unitOfWork(), stores: { pullRequests: createSqlitePullRequestStore({ db, now: () => T0 }), involvement: createSqliteInvolvementStore({ db }) }, now: () => T0 }),
    connectors, credentials, excluded: () => Promise.resolve(false), reservePercent: () => Promise.resolve(10), now: () => T0, ulid, log: logs.log('prdash:sync:cycle'),
  });

  // Every route the credentials and sources sections serve, through the real route mounting (schemas checked).
  const app = Fastify({ logger: false });
  mountRoutes(app, [...credentialHandlers({ service }), ...sourceHandlers({ sources })]);
  await app.ready();
  closers.push(() => app.close());
  const responses: string[] = [];
  const call = async (method: 'GET' | 'POST', path: string, payload?: unknown): Promise<{ status: number; json: Record<string, unknown> }> => {
    const res = await app.inject({ method, url: `/api/v1${path}`, ...(payload === undefined ? {} : { payload: payload as object }) });
    responses.push(`${method} ${path} -> ${res.statusCode} ${res.body}`);
    return { status: res.statusCode, json: JSON.parse(res.body) as Record<string, unknown> };
  };

  const platform = c.platform === 'github' ? githubPlatform : adoPlatform;
  const edition = c.platform === 'github' ? 'ghes' : 'ado-services';
  const sourceId = platform.sourceId(edition, platform.normaliseUrl(edition, url));
  const locator = c.kind === 'file' ? tokenFile : c.kind === 'keychain' ? 'contoso-token' : 'gh';

  // Add: the canary is where the credential points, and also what someone might paste into the form instead.
  const pasted = await call('POST', '/credentials', { name: 'Pasted', scopeRef: sourceId, purpose: 'api', kind: 'file', locator: PASTED });
  expect(pasted.status).toBe(422);
  const made = await call('POST', '/credentials', { name: `Contoso ${c.label}`, scopeRef: sourceId, purpose: 'api', kind: c.kind, locator });
  expect(made.status).toBe(200);
  const id = made.json['id'] as string;
  await call('GET', '/credentials');
  // Sources: add through the credential, then Test it (it signs in with the canary and records what it found), then read it all back.
  const added = await call('POST', '/sources', { platform: c.platform, edition, url });
  expect(added.status).toBe(200);
  const tested = await call('POST', '/sources/test', { id: sourceId });
  expect(tested.status).toBe(200);
  expect(tested.json['result']).toBe('ok');
  expect((tested.json['checks'] as { id: string }[]).map((k) => k.id)).toEqual(['identity', 'scopes', 'expiry']);
  await call('GET', `/credentials/status?id=${id}`);
  await call('GET', '/credentials');
  // Sources: read, and run a sync cycle with the credential.
  await call('GET', '/sources');
  const result = await cycle.run(sourceId, { trigger: 'manual', signal: new AbortController().signal });
  await call('POST', '/sources/rediscover', { id: sourceId });
  // A second credential, removed again, and one that does not exist.
  await call('POST', '/credentials', { name: 'Spare', scopeRef: `${sourceId}/spare`, purpose: 'api', kind: 'file', locator: tokenFile });
  const spare = ((await call('GET', '/credentials')).json['credentials'] as { id: string; name: string }[]).find((x) => x.name === 'Spare');
  await call('POST', '/credentials/remove', { id: spare?.id ?? 'none' });
  await call('POST', '/credentials/remove', { id: 'none' });

  // The export: the log the app wrote goes where `prdash diag` reads it, and the bundle is built from the data folder. A token-shaped
  // value in it would abort the build, so a bundle that exists is already scanned once by the app; it is scanned again here.
  mkdirSync(logsDir(dataDir), { recursive: true });
  writeFileSync(join(logsDir(dataDir), 'prdash-service.2026-03-02.1.log'), `${written.join('\n')}\n`);
  db.pragma('wal_checkpoint(TRUNCATE)');
  const { settingKeys } = await createRegistrations({});
  const bundle = await writeDiagnostics({ dataDir, repoRoot: tmp(), outDir: tmp(), now: T0, homeDir: home, settingKeys, appVersion: '0.0.1', includeNames: true });
  const exported: Artifacts = { 'export archive': gunzipSync(readFileSync(bundle.archive)).toString('latin1') };
  for (const file of bundle.files) exported[`export ${file}`] = readFileSync(join(bundle.dir, file), 'utf8');
  const artifacts: Artifacts = { ...filesUnder(dataDir), ...exported, responses: responses.join('\n'), logs: written.join('\n') };
  return { artifacts, canary, mock, ok: result.state === 'ok' };
}

const CASES: Case[] = [
  { label: 'token file', platform: 'github', kind: 'file' },
  { label: 'keychain item', platform: 'github', kind: 'keychain' },
  { label: 'gh login', platform: 'github', kind: 'cli-login' },
  { label: 'token file on Azure DevOps', platform: 'ado', kind: 'file' },
  { label: 'keychain item on Azure DevOps', platform: 'ado', kind: 'keychain' },
];

describe('the canary never leaves the credential it is kept in @AC-F12-1.3', () => {
  it.each(CASES)('$label: it reaches the platform, and no database byte, log line, response or file holds it', async (c) => {
    const { artifacts, canary, mock, ok } = await exercise(c);

    // The mock itself keeps who the credentials named and the kind of auth, never the header's value.
    expect(JSON.stringify(mock.requestLog.list())).not.toContain(canary);

    // The scan cannot pass by never using the token: the mock saw an authenticated request, and the sync read with it.
    expect(ok).toBe(true);
    const authenticated = mock.requestLog.list().filter((r) => r.auth === 'bearer' || r.auth === 'token' || r.auth === 'basic');
    expect(authenticated.length).toBeGreaterThan(0);
    expect(authenticated.every((r) => r.login !== undefined)).toBe(true);

    // The scan covers what it says it does.
    expect(Object.keys(artifacts)).toEqual(expect.arrayContaining(['responses', 'logs', 'file review-queue.db']));
    expect(artifacts['responses']).toContain('/credentials');
    expect(artifacts['logs']).toContain('credential.created');
    expect(artifacts['file review-queue.db']?.length).toBeGreaterThan(10_000);
    expect(Object.keys(artifacts)).toEqual(expect.arrayContaining(['export archive', 'export logs/app.log', 'export settings.json', 'export versions.json']));
    expect(artifacts['export logs/app.log']).toContain('credential.created');

    expect(scanArtifacts(artifacts, [canary, PASTED])).toEqual([]);
  });

});
