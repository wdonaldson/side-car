/* eslint-disable @typescript-eslint/no-explicit-any */
import type { SourceRef, TokenSource } from '@prdash/contracts';
import { Secret, createLoggerFactory, memoryDestination } from '@prdash/core';
import { createMockAdo, type MockAdo } from '@prdash/mock-ado';
import { loadScenario } from '@prdash/mock-shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createAdoConnector } from '../adapters/ado/connector.js';

// F01 T009: the Azure DevOps connector's discovery, identity, teams and file content, against the mock Azure DevOps
// (ADR-0022) in its hosted-service and Server flavours. Real requests over loopback.

const TOKEN = 'mock-ado-pat-tomas';
const tokens = (value = TOKEN): TokenSource => ({ getToken: () => Promise.resolve(new Secret(value)) });
const open: MockAdo[] = [];
afterEach(async () => {
  while (open.length > 0) await open.pop()?.close();
});

const scenario = (tweak: (ado: any) => void = () => undefined): unknown => {
  const s = JSON.parse(JSON.stringify(loadScenario('default'))) as any;
  tweak(s.ado);
  return s;
};

/** A second project the same people work in. */
const addDataPlatform = (ado: any): void => {
  ado.projects.push({
    name: 'Data Platform',
    teams: [{ name: 'Data Platform Team', members: ['mina-okafor', 'tomas-berg'] }],
    policies: [],
    repos: [{ name: 'pipelines', files: { 'README.md': '# pipelines\n' }, prs: [] }, { name: 'sandbox', files: {}, prs: [] }],
  });
};

type Flavor = 'services' | 'server';
async function start(flavor: Flavor, s: unknown = scenario(), over: { token?: string; fetch?: typeof fetch; logs?: ReturnType<typeof memoryDestination> } = {}) {
  const mock = await createMockAdo({ scenario: s, flavor, logDestination: memoryDestination() });
  open.push(mock);
  const url = await mock.listen(0);
  const src: SourceRef = { sourceId: 'ado-1', baseUrl: `${url}/contoso`, edition: flavor === 'services' ? 'ado-services' : 'ado-server' };
  const logs = over.logs ?? memoryDestination();
  const connector = createAdoConnector({ logs: createLoggerFactory({ destination: logs, level: 'debug' }), ...(over.fetch === undefined ? {} : { fetch: over.fetch }) });
  const made = connector.create(src, tokens(over.token));
  return { mock, url, src, reads: made.reads, made, logs, host: `${new URL(url).host}/contoso` };
}

const all = async <T,>(it: AsyncIterable<T>): Promise<T[]> => {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
};

describe.each<Flavor>(['services', 'server'])('discovery, %s flavour', (flavor) => {
  it('lists projects as org-level nodes and their repositories, keyed by host, collection and names', async () => {
    const { reads, host, src } = await start(flavor, scenario(addDataPlatform));
    const t = Date.now();
    const nodes = await all(reads.discover(src));
    expect(Date.now() - t).toBeLessThan(30_000);
    const projects = nodes.filter((n) => n.level === 'org');
    expect(projects.map((p) => [p.naturalKey, p.name])).toEqual([
      [`ado:${host}/Billing Platform`, 'Billing Platform'],
      [`ado:${host}/Data Platform`, 'Data Platform'],
    ]);
    const repos = nodes.filter((n) => n.level === 'repo');
    expect(repos.map((r) => r.naturalKey).sort()).toEqual([
      `ado:${host}/Billing Platform/billing-api`,
      `ado:${host}/Billing Platform/jobs`,
      `ado:${host}/Data Platform/pipelines`,
      `ado:${host}/Data Platform/sandbox`,
    ]);
    for (const r of repos) expect(r.parent).toBe(projects.find((p) => r.naturalKey.startsWith(`${p.naturalKey}/`))?.platformId);
    for (const n of nodes) expect(n.platformId).toMatch(/^[0-9a-f-]{36}$/);
    expect(nodes.every((n) => n.access === undefined || n.access === 'ok')).toBe(true);
  });

  it('sends the edition\'s api-version, Basic auth with an empty user, and nothing but reads', async () => {
    const { mock, reads, src } = await start(flavor);
    await all(reads.discover(src));
    const log = mock.requestLog.list();
    expect(log.map((r) => r.path)).toEqual(['/contoso/_apis/projects', expect.stringMatching(/^\/contoso\/[0-9a-f-]{36}\/_apis\/git\/repositories$/)]);
    const version = flavor === 'services' ? '7.1' : '7.0';
    expect(log.every((r) => r.method === 'GET' && r.auth === 'basic' && r.status === 200 && String(r.query).includes(`api-version=${version}`))).toBe(true);
    expect(mock.writeLog.list()).toEqual([]);
  });

  it('follows continuation tokens however small the server makes a page, and stops at the last', async () => {
    const { mock, reads, src } = await start(flavor, scenario(addDataPlatform));
    mock.faults.add({ kind: 'partial-pages', perPage: 1 });
    const nodes = await all(reads.discover(src));
    expect(nodes.filter((n) => n.level === 'org')).toHaveLength(2);
    expect(mock.requestLog.list().filter((r) => r.path === '/contoso/_apis/projects')).toHaveLength(2);
  });

  it('leaves out a disabled repository', async () => {
    const real = globalThis.fetch;
    const wrapped: typeof fetch = async (input, init) => {
      const res = await real(input, init);
      if (!new URL(String(input)).pathname.endsWith('/git/repositories')) return res;
      const body = (await res.json()) as { value: any[] };
      body.value[0].isDisabled = true;
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const t = await start(flavor, scenario(), { fetch: wrapped });
    expect((await all(t.reads.discover(t.src))).filter((n) => n.level === 'repo')).toHaveLength(1);
  });

  it('says why a project is empty when the token cannot read its repositories, and still lists the others', async () => {
    const real = globalThis.fetch;
    const block: { id: string | undefined } = { id: undefined };
    const wrapped: typeof fetch = async (input, init) => {
      const u = new URL(String(input));
      if (block.id !== undefined && u.pathname.includes(block.id) && u.pathname.endsWith('/git/repositories')) return new Response('{}', { status: 403 });
      return real(input, init);
    };
    const t = await start(flavor, scenario(addDataPlatform), { fetch: wrapped });
    const projects = await all(t.reads.discover(t.src));
    block.id = projects.find((p) => p.name === 'Data Platform')?.platformId;
    const again = await all(t.reads.discover(t.src));
    expect(again.find((n) => n.name === 'Data Platform')).toMatchObject({ level: 'org', access: 'no-access' });
    expect(again.filter((n) => n.level === 'repo').every((r) => r.naturalKey.includes('Billing Platform'))).toBe(true);
    expect(t.logs.text()).toContain('ado.discover.denied');
  });

  it('finds nothing in an empty organisation', async () => {
    const { reads, src } = await start(flavor, scenario((ado) => (ado.projects = [])));
    expect(await all(reads.discover(src))).toEqual([]);
  });
});

describe.each<Flavor>(['services', 'server'])('identity, %s flavour', (flavor) => {
  it('says who the credential is, by sign-in name', async () => {
    const { reads, mock } = await start(flavor);
    const id = await reads.getIdentity();
    expect(id).toMatchObject({ login: 'tomas.berg@contoso.example', displayName: 'Tomas Berg', kind: 'person', email: 'tomas.berg@contoso.example' });
    expect(id.platformUserId).toMatch(/^[0-9a-f-]{36}$/);
    // A sign-in name is only vouched for as an address where the platform's identity provider owns it.
    expect(id.emailVerified).toBe(flavor === 'services');
    // The hosted service also says whether groups can be read, with one read of the Graph API; the Server flavour has none.
    const paths = mock.requestLog.list().map((r) => r.path);
    expect(paths).toEqual(flavor === 'services' ? ['/contoso/_apis/connectionData', expect.stringMatching(/^\/contoso\/_apis\/graph\/descriptors\//)] : ['/contoso/_apis/connectionData']);
    expect(id.groupsReadable).toBe(flavor === 'services' ? true : undefined);
  });

  it('knows a service account', async () => {
    const s = scenario((ado) => ado.tokens.push({ value: 'mock-ado-pat-agent', identity: 'autofix-agent' }));
    const { reads } = await start(flavor, s, { token: 'mock-ado-pat-agent' });
    expect(await reads.getIdentity()).toMatchObject({ kind: 'service', login: 'autofix-agent@contoso.example' });
  });

  it('keeps a sign-in name that is not an address as the login, with no email', async () => {
    const real = globalThis.fetch;
    const wrapped: typeof fetch = async (input, init) => {
      const res = await real(input, init);
      if (!new URL(String(input)).pathname.endsWith('/connectionData')) return res;
      const body = (await res.json()) as any;
      body.authenticatedUser.properties.Account.$value = 'CONTOSO\\tberg';
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const { reads } = await start(flavor, scenario(), { fetch: wrapped });
    const id = await reads.getIdentity();
    expect(id.login).toBe('CONTOSO\\tberg');
    expect(id.email).toBeUndefined();
    expect(id.emailVerified).toBeUndefined();
  });
});

describe.each<Flavor>(['services', 'server'])('teams, %s flavour', (flavor) => {
  it('lists every project\'s teams as [Project]\\Team with their members\' sign-in names', async () => {
    const { reads, host } = await start(flavor, scenario(addDataPlatform));
    const teams = await all(reads.listTeams(`ado:${host}`));
    expect(teams.map((t) => [t.name, t.kind, [...(t.memberLogins ?? [])].sort()])).toEqual([
      ['[Billing Platform]\\Billing Platform Team', 'team', ['jun.takeda@contoso.example', 'priya.raman@contoso.example', 'tomas.berg@contoso.example']],
      ['[Billing Platform]\\Data Team', 'team', ['mina.okafor@contoso.example', 'sofia.alvarez@contoso.example']],
      ['[Data Platform]\\Data Platform Team', 'team', ['mina.okafor@contoso.example', 'tomas.berg@contoso.example']],
    ]);
    for (const t of teams) expect(t.platformId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('lists one project\'s teams for a project scope, and the parent is the project', async () => {
    const { reads, host } = await start(flavor, scenario(addDataPlatform));
    const teams = await all(reads.listTeams(`ado:${host}/Data Platform`));
    expect(teams.map((t) => t.name)).toEqual(['[Data Platform]\\Data Platform Team']);
    expect(await all(reads.listTeams(`ado:${host}/Nowhere`))).toEqual([]);
  });

  it('pages teams and members however small the server makes a page', async () => {
    const { mock, reads, host } = await start(flavor, scenario(addDataPlatform));
    mock.faults.add({ kind: 'partial-pages', perPage: 1 });
    const teams = await all(reads.listTeams(`ado:${host}`));
    expect(teams).toHaveLength(3);
    expect(teams.find((t) => t.name.endsWith('Billing Platform Team'))?.memberLogins).toHaveLength(3);
  });

  it('omits members, not the team, when the members are not readable', async () => {
    const real = globalThis.fetch;
    const wrapped: typeof fetch = (input, init) => (new URL(String(input)).pathname.endsWith('/members') ? Promise.resolve(new Response('{}', { status: 403 })) : real(input, init));
    const { reads, host } = await start(flavor, scenario(), { fetch: wrapped });
    const teams = await all(reads.listTeams(`ado:${host}`));
    expect(teams).toHaveLength(2);
    expect(teams.every((t) => t.memberLogins === undefined)).toBe(true);
  });

  it('does not list a nested group\'s members as people', async () => {
    const real = globalThis.fetch;
    const wrapped: typeof fetch = async (input, init) => {
      const res = await real(input, init);
      if (!new URL(String(input)).pathname.endsWith('/members')) return res;
      const body = (await res.json()) as any;
      if (body.value.length > 0) body.value[0].identity.isContainer = true;
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const { reads, host } = await start(flavor, scenario(), { fetch: wrapped });
    const team = (await all(reads.listTeams(`ado:${host}`)))[1];
    expect(team?.memberLogins).toEqual(['sofia.alvarez@contoso.example']);
  });
});

describe('security groups through the Graph API, services flavour', () => {
  const withGroups = (ado: any) => {
    ado.projects[0].groups = [
      { name: 'Contributors', description: 'Can contribute', members: ['tomas-berg', 'priya-raman'] },
      { name: 'Readers', members: ['jun-takeda'] },
    ];
  };

  it('lists a project\'s security groups after its teams as [Project]\\Group with their members, and does not repeat a team', async () => {
    const { reads, host } = await start('services', scenario(withGroups));
    const found = await all(reads.listTeams(`ado:${host}/Billing Platform`));
    expect(found.map((t) => [t.name, t.kind])).toEqual([
      ['[Billing Platform]\\Billing Platform Team', 'team'], ['[Billing Platform]\\Data Team', 'team'], ['[Billing Platform]\\Contributors', 'group'], ['[Billing Platform]\\Readers', 'group'],
    ]);
    const contributors = found.find((t) => t.name.endsWith('Contributors'));
    expect([...(contributors?.memberLogins ?? [])].sort()).toEqual(['priya.raman@contoso.example', 'tomas.berg@contoso.example']);
    expect(contributors?.parent).toBe(found[0]?.parent);
    expect(contributors?.platformId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('reads the Graph with the same credential and never asks the Server flavour for it', async () => {
    const hosted = await start('services', scenario(withGroups));
    await all(hosted.reads.listTeams(`ado:${hosted.host}`));
    expect(hosted.mock.requestLog.list().some((r) => r.path.includes('/graph/'))).toBe(true);
    const server = await start('server', scenario());
    await all(server.reads.listTeams(`ado:${server.host}`));
    expect(server.mock.requestLog.list().some((r) => r.path.includes('/graph/'))).toBe(false);
  });

  it('says what is missing when the PAT has no Graph scope: the teams stay, the groups are left out, and the identity says groups are not readable', async () => {
    const s = scenario((ado) => { withGroups(ado); ado.tokens[0].noGraph = true; });
    const { reads, host } = await start('services', s);
    const found = await all(reads.listTeams(`ado:${host}`));
    expect(found.every((t) => t.kind === 'team')).toBe(true);
    expect(found.length).toBeGreaterThan(0);
    expect((await reads.getIdentity()).groupsReadable).toBe(false);
    const ok = await start('services', scenario(withGroups));
    expect((await ok.reads.getIdentity()).groupsReadable).toBe(true);
    const server = await start('server', scenario());
    expect((await server.reads.getIdentity()).groupsReadable).toBeUndefined(); // there is no Graph to ask
  });

  it('does not list a nested group as a person among a group\'s members', async () => {
    const real = globalThis.fetch;
    const wrapped: typeof fetch = async (input, init) => {
      const res = await real(input, init);
      const url = new URL(String(input));
      if (!url.pathname.endsWith('/identities') || url.searchParams.get('subjectDescriptors') === null) return res;
      const body = (await res.json()) as any;
      body.value[0].isContainer = true;
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const { reads, host } = await start('services', scenario(withGroups), { fetch: wrapped });
    const readers = (await all(reads.listTeams(`ado:${host}`))).find((t) => t.name.endsWith('Readers'));
    expect(readers?.memberLogins).toEqual([]);
  });
});

describe('the members of a security group, as the real service answers (#650)', () => {
  const withGroups = (ado: any) => {
    ado.projects[0].groups = [
      { name: 'Contributors', description: 'Can contribute', members: ['tomas-berg', 'priya-raman'] },
      { name: 'Readers', members: ['jun-takeda'] },
    ];
  };

  it('asks for Graph subject descriptors with subjectDescriptors, never with descriptors (which answers null for each)', async () => {
    const { reads, host, mock } = await start('services', scenario(withGroups));
    const found = await all(reads.listTeams(`ado:${host}/Billing Platform`));
    expect(found.find((t) => t.name.endsWith('Contributors'))?.memberLogins).toHaveLength(2);
    const asks = mock.requestLog.list().filter((r) => r.path.endsWith('/identities'));
    expect(asks.length).toBeGreaterThan(0);
    expect(asks.every((r) => /subjectDescriptors=/.test(String(r.query ?? r.path)) || /subjectDescriptors=/.test(JSON.stringify(r)))).toBe(true);
    expect(JSON.stringify(mock.requestLog.list())).not.toMatch(/[?&]descriptors=/);
  });

  it('takes a null entry as a person the service does not know, not as a failure of the whole read', async () => {
    const real = globalThis.fetch;
    const wrapped: typeof fetch = async (input, init) => {
      const res = await real(input, init);
      const url = new URL(String(input));
      if (!url.pathname.endsWith('/identities') || url.searchParams.get('subjectDescriptors') === null) return res;
      const body = (await res.json()) as any;
      body.value[0] = null;
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const { reads, host } = await start('services', scenario(withGroups), { fetch: wrapped });
    const contributors = (await all(reads.listTeams(`ado:${host}/Billing Platform`))).find((t) => t.name.endsWith('Contributors'));
    expect(contributors?.memberLogins).toHaveLength(1);
  });

  it('keeps the other groups when one group\'s members cannot be read', async () => {
    const real = globalThis.fetch;
    let first = true;
    const wrapped: typeof fetch = async (input, init) => {
      if (new URL(String(input)).pathname.includes('/graph/memberships/') && first) {
        first = false;
        return new Response(JSON.stringify({ message: 'The service is unavailable.' }), { status: 503, headers: { 'content-type': 'application/json' } });
      }
      return real(input, init);
    };
    const { reads, host } = await start('services', scenario(withGroups), { fetch: wrapped });
    const found = await all(reads.listTeams(`ado:${host}/Billing Platform`));
    const groups = found.filter((t) => t.kind === 'group');
    expect(groups.map((g) => g.name.split('\\').pop()).sort()).toEqual(['Contributors', 'Readers']);
    expect(groups.filter((g) => g.memberLogins !== undefined)).toHaveLength(1);
    expect(groups.find((g) => g.name.endsWith('Readers'))?.memberLogins).toEqual(['jun.takeda@contoso.example']);
  });
});

describe('a group the people are in through another group (#670)', () => {
  // The normal new-project setup: `Contributors` holds the project team, and the team holds the people.
  const nested = (ado: any) => {
    ado.projects[0].groups = [
      { name: 'Contributors', members: ['autofix-agent'], memberGroups: ['Billing Platform Team'] },
      { name: 'Readers', members: ['jun-takeda'], memberGroups: ['Contributors'] },
      { name: 'Loop A', members: ['mina-okafor'], memberGroups: ['Loop B'] },
      { name: 'Loop B', members: ['sofia-alvarez'], memberGroups: ['Loop A'] },
    ];
  };
  const find = async (ado: (a: any) => void, over: Parameters<typeof start>[2] = {}) => {
    const { reads, host, mock } = await start('services', scenario(ado), over);
    const groups = (await all(reads.listTeams(`ado:${host}/Billing Platform`))).filter((t) => t.kind === 'group');
    return { by: (name: string) => groups.find((g) => g.name.endsWith(`\\${name}`)), mock };
  };
  const people = ['tomas.berg@contoso.example', 'jun.takeda@contoso.example', 'priya.raman@contoso.example'];

  it('counts the people of a team inside the group as members of the group', async () => {
    const { by } = await find(nested);
    expect(by('Contributors')?.memberLogins).toEqual(expect.arrayContaining([...people, 'autofix-agent@contoso.example']));
    expect(by('Contributors')?.memberLogins).toHaveLength(4);
  });

  it('follows a group in a group in a group, and lists each person once', async () => {
    const { by } = await find(nested);
    const readers = by('Readers')?.memberLogins ?? [];
    expect(readers).toEqual(expect.arrayContaining(['jun.takeda@contoso.example', 'tomas.berg@contoso.example', 'autofix-agent@contoso.example']));
    expect(new Set(readers).size).toBe(readers.length);
  });

  it('stops at a cycle and still counts everyone in it, for either group', async () => {
    const { by } = await find(nested);
    expect([...(by('Loop A')?.memberLogins ?? [])].sort()).toEqual(['mina.okafor@contoso.example', 'sofia.alvarez@contoso.example']);
    expect([...(by('Loop B')?.memberLogins ?? [])].sort()).toEqual(['mina.okafor@contoso.example', 'sofia.alvarez@contoso.example']);
  });

  it('says unknown, with no member list, when a nested group cannot be read, and keeps the groups it did not touch', async () => {
    const real = globalThis.fetch;
    let reads = 0;
    const wrapped: typeof fetch = async (input, init) => {
      if (new URL(String(input)).pathname.includes('/graph/memberships/')) {
        reads += 1;
        if (reads === 2) return new Response(JSON.stringify({ message: 'The service is unavailable.' }), { status: 503, headers: { 'content-type': 'application/json' } }); // the team inside Contributors
      }
      return real(input, init);
    };
    const { by } = await find(nested, { fetch: wrapped });
    expect(by('Contributors')?.memberLogins).toBeUndefined();
    expect(by('Loop A')?.memberLogins).toHaveLength(2);
  });

  it('reads a group no more than a fixed number of times, and says unknown past it rather than a short list', async () => {
    const many = (ado: any) => {
      const names = Array.from({ length: 12 }, (_, i) => `G${i}`);
      ado.projects[0].groups = names.map((n, i) => ({ name: n, members: [], memberGroups: i + 1 < names.length ? [names[i + 1]] : [] }));
    };
    const { by } = await find(many);
    expect(by('G0')?.memberLogins).toBeUndefined(); // deeper than the limit
    expect(by('G11')?.memberLogins).toEqual([]);
  });
});

describe.each<Flavor>(['services', 'server'])('file content, %s flavour', (flavor) => {
  const text = (b: Uint8Array): string => new TextDecoder().decode(b);

  it('reads the bytes of a file at a branch or a commit', async () => {
    const { reads, mock } = await start(flavor);
    expect(text(await reads.getFileContent('Billing Platform/billing-api', 'main', 'README.md'))).toBe('# billing-api\n\nSynthetic sample repository.\n');
    expect(text(await reads.getFileContent('Billing Platform/billing-api', 'a'.repeat(40), 'src/Billing/InvoiceCalculator.cs'))).toContain('class InvoiceCalculator');
    const asked = mock.requestLog.list().map((r) => String(r.query));
    expect(asked[0]).toContain('versionDescriptor.versionType=branch');
    expect(asked[1]).toContain('versionDescriptor.versionType=commit');
    expect(asked[1]).toContain('path=%2Fsrc%2FBilling%2FInvoiceCalculator.cs');
  });

  it('rejects a file that is not there as not-found, with no token in the message', async () => {
    const { reads } = await start(flavor);
    const e = await reads.getFileContent('Billing Platform/billing-api', 'main', 'nope.txt').then(() => undefined, (err: unknown) => err);
    expect(e).toMatchObject({ code: 'not-found' });
    expect(String((e as Error).message)).not.toContain(TOKEN);
  });

  it('refuses a repo that is not project/repository and a path that climbs out, before any request', async () => {
    const { reads, mock } = await start(flavor);
    for (const repo of ['billing-api', 'a/b/c', '../billing-api', 'Billing Platform/..', ' /x']) {
      await expect(reads.getFileContent(repo, 'main', 'README.md'), repo).rejects.toThrow(/project\/repository/);
    }
    for (const path of ['', '/README.md', '../x', 'a//b', './x']) await expect(reads.getFileContent('Billing Platform/billing-api', 'main', path), path).rejects.toThrow(/inside the repository/);
    expect(mock.requestLog.list()).toEqual([]);
  });
});

describe('failures', () => {
  it('maps an unknown PAT to unauthorized, and the hosted sign-in page (203) to the same', async () => {
    const t = await start('services', scenario(), { token: 'mock-ado-pat-nobody' });
    await expect(all(t.reads.discover(t.src))).rejects.toMatchObject({ code: 'unauthorized' });
    // No Authorization at all is what the hosted service answers with 203: a client must not take it for an answer.
    const real = globalThis.fetch;
    const bare: typeof fetch = (input, init) => real(input, { ...init, headers: {} });
    const u = await start('services', scenario(), { fetch: bare });
    await expect(u.reads.getIdentity()).rejects.toMatchObject({ code: 'unauthorized' });
  });

  it('maps an expired PAT to unauthorized without echoing it', async () => {
    const t = await start('services', scenario(), { token: 'mock-ado-pat-expired' });
    const e = await t.reads.getIdentity().then(() => undefined, (err: unknown) => err);
    expect(e).toMatchObject({ code: 'unauthorized' });
    expect(JSON.stringify(e)).not.toContain('mock-ado-pat-expired');
    expect(String((e as Error).stack)).not.toContain('mock-ado-pat-expired');
  });

  it('maps a throttle to rate-limited with the retry time, and reports the budget as spent until then', async () => {
    const t = await start('services');
    const before = t.reads.rateBudget();
    expect(before.remaining).toBeGreaterThan(0);
    t.mock.faults.add({ kind: 'throttle', retryAfterSeconds: 45 });
    const started = Date.now();
    const e = await all(t.reads.discover(t.src)).then(() => undefined, (err: unknown) => err);
    expect(e).toMatchObject({ code: 'rate-limited' });
    expect((e as { retryAt: number }).retryAt).toBeGreaterThanOrEqual(started + 44_000);
    const after = t.reads.rateBudget();
    expect(after.remaining).toBe(0);
    expect(after.limit).toBe(200);
    expect(after.resetAt).toBeGreaterThanOrEqual(started + 44_000);
  });

  it('maps a server error to unreachable and a dropped connection to unreachable', async () => {
    const t = await start('services');
    t.mock.faults.add({ kind: 'server-error', status: 503, times: 1 });
    await expect(t.reads.getIdentity()).rejects.toMatchObject({ code: 'unreachable' });
    t.mock.faults.add({ kind: 'offline', mode: 'reset', times: 1 });
    await expect(t.reads.getIdentity()).rejects.toMatchObject({ code: 'unreachable' });
  });

  it('says the version is not supported, not that the server is down, when the server refuses the api-version', async () => {
    const { reads, src, mock } = await start('server');
    // A source set to the hosted profile talking to a Server mock that only speaks up to 7.0: 7.1 is out of range.
    const wrong = createAdoConnector().create({ ...src, edition: 'ado-services' }, tokens());
    const e = await all(wrong.reads.discover(src)).then(() => undefined, (err: unknown) => err);
    expect(e).toMatchObject({ code: 'unsupported' });
    expect((e as Error).message).toMatch(/API version/);
    expect(mock.writeLog.list()).toEqual([]);
    expect(await all(reads.discover(src))).not.toEqual([]);
  });

  it('refuses an answer of the wrong shape, naming the field and never the value', async () => {
    const wrapped: typeof fetch = () => Promise.resolve(new Response(JSON.stringify({ value: [{ id: 7, name: 'hunter2-project' }] }), { status: 200, headers: { 'content-type': 'application/json' } }));
    const t = await start('services', scenario(), { fetch: wrapped });
    const e = await all(t.reads.discover(t.src)).then(() => undefined, (err: unknown) => err);
    expect(e).toMatchObject({ code: 'unsupported' });
    expect((e as Error).message).toMatch(/\/value\/0\/id/);
    expect((e as Error).message).not.toContain('hunter2');
  });

  it('refuses an answer that is not JSON', async () => {
    const wrapped: typeof fetch = () => Promise.resolve(new Response('<html>proxy</html>', { status: 200, headers: { 'content-type': 'text/html' } }));
    const t = await start('services', scenario(), { fetch: wrapped });
    await expect(t.reads.getIdentity()).rejects.toMatchObject({ code: 'unsupported' });
  });

  it('never logs the token or the header made from it', async () => {
    const t = await start('services', scenario(addDataPlatform));
    await all(t.reads.discover(t.src));
    await t.reads.getIdentity();
    await all(t.reads.listTeams(t.src.baseUrl));
    const basic = Buffer.from(`:${TOKEN}`).toString('base64');
    expect(t.logs.text()).not.toContain(TOKEN);
    expect(t.logs.text()).not.toContain(basic);
    expect(t.logs.text()).toContain('ado.request');
  });
});

describe('the part that comes later: posting', () => {
  it('refuses every write without a confirmed action, and with one says posting is not built', async () => {
    const t = await start('services');
    const w = Reflect.get(t.made, 'writes') as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
    for (const name of Object.keys(w)) await expect(w[name]?.(undefined, 'ado:x/p/r!1'), name).rejects.toThrow(/confirmed action/);
    const ctx = { actionId: '01KITKITKITKITKITKITKITKIT', __brand: Symbol('t') };
    await expect(w['vote']?.(ctx, 'ado:x/p/r!1', '10')).rejects.toMatchObject({ code: 'unsupported' });
    expect(t.mock.writeLog.list()).toEqual([]);
  });
});
