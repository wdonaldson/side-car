import {
  SOURCE_CONNECTOR_CONTRACT_VERSION,
  type ChangeSource,
  type ConnectorCapabilities,
  type ConnectorReads,
  type IdentityDto,
  type ScopeNodeDto,
  type SourceConnector,
  type SourceRef,
  type TeamDto,
  type TokenSource,
} from '@prdash/contracts';
import type { Logger, LoggerFactory } from '@prdash/core';
import { adoEdition } from '../../domain/ado-editions.js';
import { ConnectorFailure } from '../../domain/errors.js';
import { createAdoClient, type AdoClient } from './client.js';
import { graphReadable, readGroups } from './graph.js';
import { readOwnershipRules } from './ownership.js';
import { readPullRequest } from './pull-request.js';
import { changeSource, createPollMemory, involvement, type PollMemory, type SearchDeps } from './search.js';
import { isName } from './names.js';
import { ConnectionData, MemberList, ProjectList, RepoList, TeamList, parseResponse } from './schema.js';

export interface AdoConnectorOptions {
  /** Log destination for `prdash:connectors:ado`. Default: no logging. */
  logs?: LoggerFactory;
  fetch?: typeof fetch;
  now?: () => number;
}

const CAPABILITIES: ConnectorCapabilities = {
  voteKinds: ['10', '5', '-5', '-10'],
  rerunChecks: 'all',
  autoMerge: true,
  iterations: true,
  ownershipSource: 'path-policy',
};

const PAGE = 100;
const silent: Logger = {
  trace: () => undefined, debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined, fatal: () => undefined,
  child: () => silent,
};

// The write port's own names stay out of every file but `actions` and the contracts (write-path.test.ts, @TM-WRITE-IMPORT):
// its type is reached through the contract's `create`, and a context only ever arrives as an argument.
type Writes = ReturnType<SourceConnector['create']>['writes'];
type Ctx = Parameters<Writes['vote']>[0];

const notBuilt = (what: string, task: string): ConnectorFailure =>
  new ConnectorFailure('unsupported', `The Azure DevOps connector does not read ${what} yet (${task}).`);

/** Only a context minted by `actions` (a person's click) may reach a write: nothing here sends one yet. */
function requireContext(ctx: Ctx | undefined, op: string): void {
  if (ctx === undefined || ctx === null || ctx.__brand === undefined || !ctx.actionId) throw new Error(`${op}: a write needs a confirmed action`);
}

/**
 * The Azure DevOps connector (ADR-0013). So far: discovery of projects and repositories, identity, teams and file content
 * (F01 T009). PR reads and change hints come with the next task, posting with F05; until then they say `unsupported` and
 * send nothing, and the contract kit is told they are unfinished.
 */
export function createAdoConnector(options: AdoConnectorOptions = {}): SourceConnector {
  const now = options.now ?? Date.now;
  const log = options.logs?.log('prdash:connectors:ado') ?? silent;
  // What polls of a source learned (which PRs moved, what their threads said): the next poll reads only what its turn or the list says.
  const memories = new Map<string, PollMemory>();

  return {
    id: 'ado',
    contract: 'source-connector',
    contractVersion: SOURCE_CONNECTOR_CONTRACT_VERSION,
    platform: 'ado',
    capabilities: CAPABILITIES,
    create(src: SourceRef, tokens: TokenSource) {
      const edition = adoEdition(src.edition);
      const graph = edition.graph(src.baseUrl);
      const client = createAdoClient({ root: edition.rest(src.baseUrl), ...(graph === undefined ? {} : { graphRoot: graph }), apiVersion: edition.apiVersion, tokens, fetch: options.fetch ?? fetch, log, now });
      const memory = memories.get(src.sourceId) ?? memories.set(src.sourceId, createPollMemory()).get(src.sourceId) as PollMemory;
      return { reads: reads(client, `ado:${edition.host(src.baseUrl)}`, edition.rest(src.baseUrl), edition.vouchesForEmail, graph !== undefined, log, now, memory), writes: writes() };
    },
  };
}

const DENIED = new Set(['sso-required', 'no-access']);

function reads(client: AdoClient, key: string, webBase: string, vouchesForEmail: boolean, hasGraph: boolean, log: Logger, now: () => number, memory: PollMemory): ConnectorReads {
  const prefix = `${key}/`;
  let me: Promise<string> | undefined;
  const deps: SearchDeps = { client, prefix, log, now, memory, me: () => (me ??= identity().then((i) => i.platformUserId, (e: unknown) => { me = undefined; throw e; })) };
  async function* projects(signal?: AbortSignal): AsyncIterable<{ id: string; name: string }> {
    for await (const page of client.tokenPages('/projects', { what: 'your projects', ...(signal === undefined ? {} : { signal }) })) {
      for (const p of parseResponse(ProjectList, 'the project list', page).value) if (p.state === undefined || p.state === 'wellFormed') yield p;
    }
  }

  async function identity(): Promise<IdentityDto> {
    const res = await client.get('/connectionData', { version: 'none', what: 'your account' });
    const u = parseResponse(ConnectionData, 'your account', await res.json()).authenticatedUser;
    const account = u.properties?.Account?.$value;
    const displayName = u.customDisplayName ?? u.providerDisplayName;
    const login = account ?? displayName;
    if (login === undefined || login === '') throw new ConnectorFailure('unsupported', 'Azure DevOps did not say who this credential belongs to.');
    const isEmail = account !== undefined && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(account);
    return {
      platformUserId: u.id,
      login,
      kind: u.properties?.SchemaClassName?.$value === 'Service' ? 'service' : 'person',
      ...(displayName === undefined || displayName === '' ? {} : { displayName }),
      // The sign-in name of an Entra or Microsoft account is vouched for by that identity provider; a Windows account is not an address.
      ...(isEmail ? { email: account, emailVerified: vouchesForEmail } : {}),
      // Whether group and team membership can be read: the Graph API needs its own scope. An edition without a Graph says nothing.
      ...(hasGraph ? { groupsReadable: await graphReadable(client, u.id) } : {}),
    };
  }

  return {
    async *discover() {
      for await (const p of projects()) {
        const node: ScopeNodeDto = { level: 'org', platformId: p.id, naturalKey: `${key}/${p.name}`, name: p.name };
        let repos: ScopeNodeDto[];
        try {
          const body = await (await client.get('/git/repositories', { project: p.id, what: `project ${p.name}` })).json();
          repos = parseResponse(RepoList, `the repository list of ${p.name}`, body).value
            .filter((r) => r.isDisabled !== true)
            .map((r) => ({ level: 'repo', platformId: r.id, naturalKey: `${key}/${p.name}/${r.name}`, name: r.name, parent: p.id }));
        } catch (e) {
          // One project the token cannot read does not hide the others; the node says why it is empty.
          if (e instanceof ConnectorFailure && DENIED.has(e.code)) {
            log.info('ado.discover.denied', { project: p.name, code: e.code });
            yield { ...node, access: e.code as 'no-access' | 'sso-required' };
            continue;
          }
          throw e;
        }
        yield node;
        yield* repos;
      }
    },

    changeSource(src, scopes, since, options): ChangeSource {
      return changeSource(deps, src.sourceId, scopes, since, options?.excluded);
    },

    involvement: (_src, scopes, signal, options) => involvement(deps, scopes, signal, options?.excluded),

    getPrDetail: (prKey) => readPullRequest(client, { prefix, webBase, prKey, log, trailerMemory: memory.trailers }),

    async getFileContent(repo, sha, path) {
      const [project, name, ...rest] = repo.split('/');
      if (project === undefined || name === undefined || rest.length > 0 || !isName(project) || !isName(name)) throw new Error('getFileContent: repo must be project/repository');
      const segments = path.split('/');
      if (path === '' || path.startsWith('/') || segments.some((s) => s === '' || s === '.' || s === '..')) throw new Error('getFileContent: path must be inside the repository');
      const res = await client.get(`/git/repositories/${encodeURIComponent(name)}/items`, {
        project,
        what: `${repo}/${path}`,
        accept: 'application/octet-stream',
        query: {
          path: `/${path}`,
          download: 'true',
          'versionDescriptor.version': sha,
          'versionDescriptor.versionType': /^[0-9a-f]{40}$/i.test(sha) ? 'commit' : 'branch',
        },
      });
      return res.bytes();
    },

    getOwnershipRules: (repo, ref) => readOwnershipRules(client, repo, ref, log),

    getIdentity: identity,

    async *listTeams(scope): AsyncIterable<TeamDto> {
      const prefix = `${key}/`;
      const only = scope.startsWith(prefix) && !scope.slice(prefix.length).includes('/') ? scope.slice(prefix.length) : undefined;
      const targets: { id: string; name: string }[] = [];
      for await (const p of projects()) if (only === undefined || p.name === only) targets.push(p);

      for (const p of targets) {
        const teams: { id: string; name: string }[] = [];
        try {
          for await (const page of client.skipPages(`/projects/${encodeURIComponent(p.id)}/teams`, { what: `the teams of ${p.name}`, top: PAGE })) {
            teams.push(...parseResponse(TeamList, `the teams of ${p.name}`, page).value);
          }
        } catch (e) {
          if (e instanceof ConnectorFailure && DENIED.has(e.code)) {
            log.info('ado.teams.denied', { project: p.name, code: e.code });
            continue;
          }
          throw e;
        }
        const listed = new Set<string>();
        for (const t of teams) {
          const members = await memberLogins(client, p, t);
          listed.add(t.name);
          yield {
            platformId: t.id,
            // The spelling the service shows for a group, and the one a required-reviewer policy and a reviewer carry.
            name: `[${p.name}]\\${t.name}`,
            kind: 'team',
            parent: p.id,
            ...(members === undefined ? {} : { memberLogins: members }),
          };
        }
        // The security groups that are not teams: only where there is a Graph API, and only if this credential may read it.
        if (hasGraph) yield* (await readGroups(client, p, listed, log)) ?? [];
      }
    },

    rateBudget: () => client.budget(),
  };
}

async function memberLogins(client: AdoClient, p: { id: string; name: string }, t: { id: string; name: string }): Promise<string[] | undefined> {
  const out: string[] = [];
  try {
    for await (const page of client.skipPages(`/projects/${encodeURIComponent(p.id)}/teams/${encodeURIComponent(t.id)}/members`, { what: `the members of ${p.name}/${t.name}`, top: PAGE })) {
      // A nested group is not a person: its own members are not expanded here.
      for (const m of parseResponse(MemberList, `the members of ${p.name}/${t.name}`, page).value) if (m.identity.isContainer !== true) out.push(m.identity.uniqueName);
    }
  } catch (e) {
    if (e instanceof ConnectorFailure && (e.code === 'no-access' || e.code === 'sso-required' || e.code === 'not-found')) return undefined;
    throw e;
  }
  return out;
}

function writes(): Writes {
  const refuse = (op: string) => (ctx: Ctx): Promise<never> => {
    try {
      requireContext(ctx, op);
    } catch (e) {
      return Promise.reject(e instanceof Error ? e : new Error(String(e)));
    }
    return Promise.reject(notBuilt('posting', 'F05'));
  };
  return {
    vote: refuse('vote'), comment: refuse('comment'), reply: refuse('reply'), setThreadState: refuse('setThreadState'), merge: refuse('merge'),
    setAutoMerge: refuse('setAutoMerge'), setReviewers: refuse('setReviewers'), setAssignee: refuse('setAssignee'), setLabels: refuse('setLabels'),
    close: refuse('close'), rerunChecks: refuse('rerunChecks'),
  };
}
