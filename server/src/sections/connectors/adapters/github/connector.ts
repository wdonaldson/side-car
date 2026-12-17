import {
  SOURCE_CONNECTOR_CONTRACT_VERSION,
  type ChangeSource,
  type ConnectorCapabilities,
  type ConnectorReads,
  type IdentityDto,
  type InvolvementHit,
  type ScopeNodeDto,
  type SourceConnector,
  type SourceRef,
  type TeamDto,
  type TokenSource,
} from '@prdash/contracts';
import type { Logger, LoggerFactory } from '@prdash/core';
import { githubEdition } from '../../domain/editions.js';
import { ConnectorFailure } from '../../domain/errors.js';
import { createGithubClient, type GithubClient } from './client.js';
import { isRepo } from './names.js';
import { readOwnershipRules } from './ownership.js';
import type { TrailerMemory } from '../../domain/trailers.js';
import { readPullRequest } from './pull-request.js';
import { changeSource, involvement, type SearchDeps } from './search.js';
import { EmailList, MemberList, OrgList, RepoList, TeamList, UserResponse, parseResponse } from './schema.js';

export interface GithubConnectorOptions {
  /** Log destination for `prdash:connectors:github`. Default: no logging. */
  logs?: LoggerFactory;
  fetch?: typeof fetch;
  now?: () => number;
  /**
   * Where the API lives, in place of the source's edition. For tests of the `github.com` layout, whose real API host
   * (api.github.com) cannot be reached from one; every other edition uses its own profile.
   */
  endpoints?: (baseUrl: string) => { rest: string; graphql: string };
}

const CAPABILITIES: ConnectorCapabilities = {
  voteKinds: ['approve', 'request-changes', 'comment'],
  rerunChecks: 'actions-only',
  autoMerge: true,
  iterations: false,
  ownershipSource: 'codeowners',
};

const PER_PAGE = 100;
const silent: Logger = {
  trace: () => undefined, debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined, fatal: () => undefined,
  child: () => silent,
};

// The write port's own names stay out of every file but `actions` and the contracts (write-path.test.ts, @TM-WRITE-IMPORT):
// its type is reached through the contract's `create`, and a context only ever arrives as an argument.
type Writes = ReturnType<SourceConnector['create']>['writes'];
type Ctx = Parameters<Writes['vote']>[0];

const notBuilt = (what: string, task: string): ConnectorFailure =>
  new ConnectorFailure('unsupported', `The GitHub connector does not read ${what} yet (${task}).`);

/** Only a context minted by `actions` (a person's click) may reach a write: nothing here sends one yet. */
function requireContext(ctx: Ctx | undefined, op: string): void {
  if (ctx === undefined || ctx === null || ctx.__brand === undefined || !ctx.actionId) throw new Error(`${op}: a write needs a confirmed action`);
}

/**
 * The GitHub connector (ADR-0013). So far: discovery, identity, teams and file content (F01 T008), and PR reads: detail,
 * change hints and involvement (T010). Ownership rules come with a later task and posting with F05; until then they say
 * `unsupported` and send nothing, and the contract kit is told they are unfinished.
 */
/** GitHub sends `2026-12-31 12:00:00 UTC` for a token that expires; a token that does not expire sends nothing. */
function tokenExpiry(header: string | null): number | undefined {
  if (header === null) return undefined;
  const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) UTC$/.exec(header.trim());
  if (m === null) return undefined;
  const t = Date.parse(`${m[1] ?? ''}T${m[2] ?? ''}Z`);
  return Number.isFinite(t) ? t : undefined;
}

export function createGithubConnector(options: GithubConnectorOptions = {}): SourceConnector {
  const now = options.now ?? Date.now;
  const log = options.logs?.log('prdash:connectors:github') ?? silent;
  // What the reads of a source learned about the commits of its PRs: one per source, since sync makes a client for each cycle.
  const trailerMemories = new Map<string, TrailerMemory>();

  return {
    id: 'github',
    contract: 'source-connector',
    contractVersion: SOURCE_CONNECTOR_CONTRACT_VERSION,
    platform: 'github',
    capabilities: CAPABILITIES,
    create(src: SourceRef, tokens: TokenSource) {
      const edition = githubEdition(src.edition);
      const rest = options.endpoints?.(src.baseUrl).rest ?? edition.rest(src.baseUrl);
      const graphql = options.endpoints?.(src.baseUrl).graphql ?? edition.graphql(src.baseUrl);
      const host = edition.host(src.baseUrl);
      const client = createGithubClient({ rest, graphql, tokens, fetch: options.fetch ?? fetch, log, now });
      const trailers = trailerMemories.get(src.sourceId) ?? trailerMemories.set(src.sourceId, new Map()).get(src.sourceId) as TrailerMemory;
      return { reads: reads(client, host, log, trailers), writes: writes() };
    },
  };
}

function reads(client: GithubClient, host: string, log: Logger, trailers: TrailerMemory): ConnectorReads {
  const searches = (): SearchDeps => ({ client, host, log });
  const orgKey = (login: string): string => `gh:${host}/${login}`;

  async function* orgs(signal?: AbortSignal): AsyncIterable<{ login: string; node_id: string }> {
    for await (const page of client.pages(`/user/orgs?per_page=${PER_PAGE}`, { what: 'your organisations', ...(signal === undefined ? {} : { signal }) })) {
      yield* parseResponse(OrgList, 'the organisation list', page);
    }
  }

  /**
   * Repositories the credential reaches outside the organisations it belongs to: its own, and ones it collaborates on. Each
   * owner is a namespace node (level `org`, named by its login) holding those repos; an organisation already listed is not
   * listed twice. A refusal here does not hide the rest.
   */
  async function* ownNamespaces(listed: ReadonlySet<string>): AsyncIterable<ScopeNodeDto> {
    const byOwner = new Map<string, { node_id: string; repos: { name: string; node_id: string }[] }>();
    try {
      for await (const page of client.pages(`/user/repos?affiliation=owner,collaborator&per_page=${PER_PAGE}`, { what: 'your repositories' })) {
        for (const r of parseResponse(RepoList, 'your repositories', page)) {
          if (listed.has(r.owner.login)) continue;
          const entry = byOwner.get(r.owner.login) ?? { node_id: r.owner.node_id, repos: [] };
          entry.repos.push({ name: r.name, node_id: r.node_id });
          byOwner.set(r.owner.login, entry);
        }
      }
    } catch (e) {
      if (e instanceof ConnectorFailure && (e.code === 'sso-required' || e.code === 'no-access' || e.code === 'not-found')) {
        log.info('github.discover.own-repos-denied', { code: e.code });
        return;
      }
      throw e;
    }
    for (const [login, owner] of byOwner) {
      yield { level: 'org', platformId: owner.node_id, naturalKey: orgKey(login), name: login };
      for (const r of owner.repos) yield { level: 'repo', platformId: r.node_id, naturalKey: `${orgKey(login)}/${r.name}`, name: r.name, parent: owner.node_id };
    }
  }

  return {
    async *discover() {
      const orgLogins = new Set<string>();
      for await (const org of orgs()) {
        orgLogins.add(org.login);
        const node: ScopeNodeDto = { level: 'org', platformId: org.node_id, naturalKey: orgKey(org.login), name: org.login };
        const repos: ScopeNodeDto[] = [];
        try {
          for await (const page of client.pages(`/orgs/${encodeURIComponent(org.login)}/repos?per_page=${PER_PAGE}&type=all`, { what: `organisation ${org.login}` })) {
            for (const r of parseResponse(RepoList, `the repository list of ${org.login}`, page)) {
              repos.push({ level: 'repo', platformId: r.node_id, naturalKey: `${orgKey(org.login)}/${r.name}`, name: r.name, parent: org.node_id });
            }
          }
        } catch (e) {
          // One organisation the token cannot read does not hide the others; the node says why it is empty.
          if (e instanceof ConnectorFailure && (e.code === 'sso-required' || e.code === 'no-access')) {
            log.info('github.discover.denied', { org: org.login, code: e.code });
            yield { ...node, access: e.code };
            continue;
          }
          throw e;
        }
        yield node;
        yield* repos;
      }
      yield* ownNamespaces(orgLogins);
    },

    changeSource: (src, scopes, since, options): ChangeSource => changeSource(searches(), src.sourceId, scopes, since, options?.excluded),

    involvement: (_src, scopes, signal, options): AsyncIterable<InvolvementHit> => involvement(searches(), scopes, signal, options?.excluded),

    getPrDetail: (prKey) => readPullRequest(client, host, prKey, log, trailers),

    async getFileContent(repo, sha, path) {
      if (!isRepo(repo)) throw new Error(`getFileContent: repo must be owner/name`);
      const segments = path.split('/');
      if (path === '' || path.startsWith('/') || segments.some((s) => s === '' || s === '.' || s === '..')) throw new Error('getFileContent: path must be inside the repository');
      const url = `/repos/${repo}/contents/${segments.map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(sha)}`;
      const res = await client.get(url, { accept: 'application/vnd.github.raw+json', what: `${repo}/${path}` });
      return res.bytes();
    },

    getOwnershipRules: (repo, ref) => readOwnershipRules(client, repo, ref, log),

    async getIdentity(): Promise<IdentityDto> {
      const res = await client.get('/user', { what: 'your account' });
      const u = parseResponse(UserResponse, 'your account', await res.json());
      // Classic tokens say what they can do; a fine-grained token says nothing, and then we do not claim either way.
      const scopes = res.headers.get('x-oauth-scopes');
      const groupsReadable = scopes === null ? undefined : /(?:^|,\s*)(?:read|write|admin):org(?:,|$)/.test(scopes);
      // Names only: the header lists what the token may do, never the token. A fine-grained token sends none.
      const scopeNames = scopes === null ? [] : scopes.split(',').map((s) => s.trim()).filter((s) => s !== '');
      const expiresAt = tokenExpiry(res.headers.get('github-authentication-token-expiration'));
      const id: IdentityDto = {
        platformUserId: u.node_id,
        login: u.login,
        kind: u.type === 'Bot' ? 'bot' : 'person',
        ...(typeof u.name === 'string' && u.name !== '' ? { displayName: u.name } : {}),
        ...(groupsReadable === undefined ? {} : { groupsReadable }),
        ...(scopes === null ? {} : { scopes: scopeNames }),
        ...(expiresAt === undefined ? {} : { tokenExpiresAt: expiresAt }),
      };
      // Only /user/emails vouches for an address; a public profile email is kept, but not as verified.
      const verified = await primaryVerifiedEmail(client);
      if (verified !== undefined) return { ...id, email: verified, emailVerified: true };
      if (typeof u.email === 'string' && u.email !== '') return { ...id, email: u.email, emailVerified: false };
      return id;
    },

    async *listTeams(scope): AsyncIterable<TeamDto> {
      const prefix = `gh:${host}/`;
      const only = scope.startsWith(prefix) && !scope.slice(prefix.length).includes('/') ? scope.slice(prefix.length) : undefined;
      const logins: string[] = [];
      if (only !== undefined) logins.push(only);
      else for await (const o of orgs()) logins.push(o.login);

      for (const login of logins) {
        const teams: { slug: string; node_id: string; parent?: { node_id: string } | null }[] = [];
        try {
          for await (const page of client.pages(`/orgs/${encodeURIComponent(login)}/teams?per_page=${PER_PAGE}`, { what: `the teams of ${login}` })) {
            teams.push(...parseResponse(TeamList, `the teams of ${login}`, page));
          }
        } catch (e) {
          if (e instanceof ConnectorFailure && (e.code === 'sso-required' || e.code === 'no-access')) {
            log.info('github.teams.denied', { org: login, code: e.code });
            continue;
          }
          throw e;
        }
        for (const t of teams) {
          const members = await memberLogins(client, login, t.slug);
          yield {
            platformId: t.node_id,
            name: `${login}/${t.slug}`,
            kind: 'team',
            ...(t.parent?.node_id === undefined ? {} : { parent: t.parent.node_id }),
            ...(members === undefined ? {} : { memberLogins: members }),
          };
        }
      }
    },

    rateBudget: () => client.budget(),
  };
}

async function primaryVerifiedEmail(client: GithubClient): Promise<string | undefined> {
  try {
    const res = await client.get('/user/emails', { what: 'your email addresses' });
    const list = parseResponse(EmailList, 'your email addresses', await res.json());
    return list.find((e) => e.primary && e.verified)?.email;
  } catch (e) {
    // Without the `user:email` scope GitHub answers 404 (or 403): an unreadable address is not a failure.
    if (e instanceof ConnectorFailure && (e.code === 'not-found' || e.code === 'no-access')) return undefined;
    throw e;
  }
}

async function memberLogins(client: GithubClient, org: string, slug: string): Promise<string[] | undefined> {
  const out: string[] = [];
  try {
    for await (const page of client.pages(`/orgs/${encodeURIComponent(org)}/teams/${encodeURIComponent(slug)}/members?per_page=${PER_PAGE}`, { what: `the members of ${org}/${slug}` })) {
      out.push(...parseResponse(MemberList, `the members of ${org}/${slug}`, page).map((m) => m.login));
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
