/**
 * build:sample and check:sample (F18 story 8, ADR-0024). The sample pack, `packs/sample-pack.json`, is the made-up PRs of the mock
 * scenario `default` as the real sync reads them: this script starts both mock platforms, runs the app's real connectors, cache and
 * cycle into a throw-away in-memory database on a fixed clock, closes two PRs the way the platforms would, and dumps the allow-listed
 * tables with every time as an age before the reference instant (`server/src/sections/sample/domain/pack.ts`). It is development
 * tooling (a bin, so the dependency rule lets it import the mocks) and the only place the mocks meet the pack: the running service reads the committed file and never the mocks.
 *
 *   tsx server/src/bin/build-sample-pack.ts            write packs/sample-pack.json
 *   tsx server/src/bin/build-sample-pack.ts --check    rebuild in memory; fail if the committed file differs or is over its size cap
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Secret, createLoggerFactory, memoryDestination } from '@prdash/core';
import { createMockAdo } from '@prdash/mock-ado';
import { createMockGithub } from '@prdash/mock-github';
import { loadScenario } from '@prdash/mock-shared';
import { createAdoConnector, createGithubConnector } from '../sections/connectors/index.js';
import {
  PACK_TABLES, PACK_VERSION, SAMPLE_PRINCIPAL, mapTimes, type Cell, type PackTable, type SamplePack,
} from '../sections/sample/domain/pack.js';
import {
  createSqliteClosedPrStore, createSqliteDirectoryStore, createSqliteInteractionStore, createSqliteInvolvementStore, createSqlitePullRequestStore, createSqliteSourceIdentityStore,
  createSqliteSourceStore, createSqliteSyncStateStore, createUnitOfWork, openMemoryStorage, registerStorageRepositories,
} from '../sections/storage/index.js';
import { createIdentityBuilder } from '../sections/directory/index.js';
import { adoPlatform, createCycle, createIdentityReader, createPrCache, createSourcesService, githubPlatform } from '../sections/sync/index.js';

export const PACK_FILE = fileURLToPath(new URL('../../../packs/sample-pack.json', import.meta.url));
/** The size cap of the committed pack (D20: under 150 KB). */
export const MAX_PACK_BYTES = 150_000;

const T0 = Date.UTC(2026, 2, 2, 10); // the scenario's own clock: Monday 10:00 UTC
const POLL = 5 * 60_000;
const iso = (t: number): string => new Date(t).toISOString().replace('.000Z', 'Z');

/* eslint-disable @typescript-eslint/no-explicit-any */
export async function buildSamplePack(): Promise<SamplePack> {
  const scenario = JSON.parse(JSON.stringify(loadScenario('default'))) as any;
  // The scenario's only PR waiting on the user closes below, which would leave "Waiting on me" and Focus empty on the first look at the
  // app. So one open PR on each platform, written by someone else, asks the user for a review (the user is `priya-raman` on GitHub and
  // `tomas-berg` on Azure DevOps).
  const ghAsk = scenario.repos?.flatMap((r: any) => r.prs ?? []).find((p: any) => p.number === 57);
  const adoAsk = scenario.ado?.projects?.flatMap((pr: any) => pr.repos.flatMap((r: any) => r.prs)).find((p: any) => p.id === 2010);
  if (ghAsk === undefined || adoAsk === undefined) throw new Error('the default scenario no longer has the PRs the sample pack asks the user to review: update server/src/bin/build-sample-pack.ts');
  ghAsk.requestedReviewers = [...(ghAsk.requestedReviewers ?? []), 'priya-raman'];
  adoAsk.reviewers = [...(adoAsk.reviewers ?? []), { identity: 'tomas-berg', isRequired: true }];
  const github = await createMockGithub({ scenario, logDestination: memoryDestination() });
  const ado = await createMockAdo({ scenario, flavor: 'services', logDestination: memoryDestination() });
  const db = openMemoryStorage();
  try {
    let now = T0;
    let n = 0;
    const ulid = (): never => `SAMPLE${String(++n).padStart(20, '0')}` as never;
    const registry = createUnitOfWork(db);
    registerStorageRepositories(registry, { now: () => now, ulid, localDay: () => '2026-03-02' });
    const logs = createLoggerFactory({ destination: memoryDestination(), level: 'error' });
    const connectors = { list: () => [createGithubConnector({ logs, now: () => now }), createAdoConnector({ logs, now: () => now })] };
    const credentials = { tokenSource: (src: { sourceId: string }) => ({ getToken: () => Promise.resolve(new Secret(src.sourceId.startsWith('ado:') ? 'mock-ado-pat-tomas' : 'mock-token-priya')) }) };
    const sources = createSqliteSourceStore({ db });
    const identities = createSqliteSourceIdentityStore({ db });
    const service = createSourcesService({ stores: { sources, identities }, unitOfWork: registry.forSection('sync'), connectors, platforms: [githubPlatform, adoPlatform], credentials, ownerId: SAMPLE_PRINCIPAL, now: () => now });
    const cache = createPrCache({ unitOfWork: registry.unitOfWork(), stores: { pullRequests: createSqlitePullRequestStore({ db, now: () => now }), involvement: createSqliteInvolvementStore({ db }) }, now: () => now });
    const cycle = createCycle({
      stores: { sources, identities, state: createSqliteSyncStateStore({ db }) }, unitOfWork: registry.unitOfWork(), cache, connectors, credentials,
      excluded: () => Promise.resolve(false), reservePercent: () => Promise.resolve(5), now: () => now, ulid,
    });
    const ghUrl = await github.listen(0);
    const adoUrl = await ado.listen(0);
    const ghHost = new URL(ghUrl).host;
    const adoHost = new URL(adoUrl).host;
    const ghId = (await service.add({ platform: 'github', edition: 'ghes', url: ghUrl })).source.id;
    const adoId = (await service.add({ platform: 'ado', edition: 'ado-services', url: `${adoUrl}/contoso` })).source.id;
    const poll = async (): Promise<void> => {
      for (const id of [ghId, adoId]) await cycle.run(id, { trigger: 'scheduled', signal: new AbortController().signal } as any);
    };
    await poll();
    // Who "me" is on each source, and the teams: the real service has the worker's `directory.refresh` job build them after a sync. Without
    // them nothing is "waiting on me" and Focus is empty, which is a poor first look at the app.
    const directoryStore = createSqliteDirectoryStore(db);
    await createIdentityBuilder({ store: directoryStore, reader: createIdentityReader({ stores: { sources, identities } }), ownerId: SAMPLE_PRINCIPAL, ulid }).refresh();

    // Two PRs close, as the platforms would report them: an Azure DevOps PR completes and a GitHub PR merges. Sync writes `closed_pr` from
    // the detail it fetches in that poll. The user's own part in them is recorded through the interaction store, as the app does.
    const adoPr = ado.world.allPrs().find((x) => x.pr.id === 2003)?.pr as any;
    const repo = github.world.repos.find((r) => r.prs.some((p) => p.state === 'open'));
    const ghPr = repo?.prs.find((p) => p.state === 'open') as any;
    if (adoPr === undefined || ghPr === undefined) throw new Error('the default scenario no longer has the PRs the sample pack closes: update server/src/bin/build-sample-pack.ts');
    adoPr.status = 'completed';
    adoPr.closedDate = iso(now + 60_000);
    ghPr.state = 'closed';
    ghPr.merged = true;
    ghPr.closedAt = iso(now + 60_000);
    ghPr.mergedAt = ghPr.closedAt;
    ghPr.updatedAt = ghPr.closedAt;
    now += POLL;
    await poll();
    const closed = await createSqliteClosedPrStore(db).list(SAMPLE_PRINCIPAL);
    if (closed.length < 2) throw new Error(`the sample pack expected two closed PRs and sync wrote ${closed.length}`);
    const interactions = createSqliteInteractionStore(db);
    let k = 0;
    for (const row of [...closed].sort((a, b) => a.prKey.localeCompare(b.prKey))) {
      for (const kind of ['viewed-file', 'approved'] as const) {
        await interactions.record({ ownerId: SAMPLE_PRINCIPAL, prKey: row.prKey, id: `SAMPLEI${String(++k).padStart(19, '0')}`, kind, at: row.closedAt - (kind === 'approved' ? 30 : 600) * 60_000, summary: kind === 'viewed-file' ? 'README.md' : '' });
      }
    }
    now += POLL;

    // Dump the allow-listed tables. The mocks' loopback addresses become made-up hosts; ages replace times.
    const reference = now;
    const rewrite = (s: string): string => s
      .split(`http://${ghHost}`).join('https://github.sample.invalid').split(ghHost).join('github.sample.invalid')
      .split(`http://${adoHost}`).join('https://dev.azure.sample.invalid').split(adoHost).join('dev.azure.sample.invalid');
    const tables: Record<string, PackTable> = {};
    for (const name of PACK_TABLES) {
      const info = db.prepare(`pragma table_info(${name})`).all() as { name: string }[];
      const columns = info.map((c) => c.name);
      const rows = (db.prepare(`SELECT ${columns.join(', ')} FROM ${name}`).all() as Record<string, Cell>[])
        .map((r) => columns.map((c): Cell => (typeof r[c] === 'string' ? rewrite(r[c] as string) : (r[c] ?? null))))
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
      tables[name] = mapTimes(name, { columns, rows }, (t) => reference - t);
    }
    return { version: PACK_VERSION, reference, tables };
  } finally {
    db.close();
    await github.close();
    await ado.close();
  }
}

/** One row a line, so a change shows in a diff. Stable: tables in pack order, rows sorted. */
export function serialisePack(pack: SamplePack): string {
  const tables = PACK_TABLES.map((name) => {
    const t = pack.tables[name] as PackTable;
    return `${JSON.stringify(name)}:{"columns":${JSON.stringify(t.columns)},"rows":[\n${t.rows.map((r) => JSON.stringify(r)).join(',\n')}]}`;
  });
  return `{"version":${pack.version},"reference":${pack.reference},"tables":{\n${tables.join(',\n')}}}\n`;
}

async function main(): Promise<void> {
  const check = process.argv.includes('--check');
  const text = serialisePack(await buildSamplePack());
  if (!check) {
    writeFileSync(PACK_FILE, text);
    process.stdout.write(`build:sample: wrote packs/sample-pack.json (${text.length} bytes).\n`);
    return;
  }
  const problems: string[] = [];
  let committed = '';
  try {
    committed = readFileSync(PACK_FILE, 'utf8');
  } catch {
    problems.push('packs/sample-pack.json is missing. Fix: run `npm run build:sample` and commit packs/sample-pack.json.');
  }
  if (committed !== '' && committed !== text) problems.push('packs/sample-pack.json is not what the mocks and the schema now give. Fix: run `npm run build:sample` and commit packs/sample-pack.json (any change to a mock, a scenario or the database schema makes it differ, so merging main can need it too). In a merge conflict on this file, take either side and run it; never merge the rows by hand.');
  if (text.length > MAX_PACK_BYTES) problems.push(`the sample pack is ${text.length} bytes, over its ${MAX_PACK_BYTES} cap (D20). Fix: build it from fewer PRs.`);
  if (problems.length > 0) {
    process.stderr.write(`check:sample failed with ${problems.length} problem${problems.length === 1 ? '' : 's'}:\n${problems.map((p) => `  - ${p}`).join('\n')}\n`);
    process.exit(1);
  }
  process.stdout.write(`check:sample: packs/sample-pack.json matches the mocks and the schema (${text.length} bytes).\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((e: unknown) => {
    process.stderr.write(`${e instanceof Error ? e.stack ?? e.message : String(e)}\n`);
    process.exit(1);
  });
}
