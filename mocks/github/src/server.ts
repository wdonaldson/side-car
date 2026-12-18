import { createLoggerFactory, withCorrelation, type LogDestination, type LogLevel } from '@prdash/core';
import {
  LoopbackListener, SCENARIO_DIR, RequestLog, WriteLog, authKindOf, graphqlOf, gitHttp, isGitFetch, isWrite, loadScenario, openGitStore, registerControl, scenarioNames,
  ScenarioError, sshRoutes, startSshGit, type GitStore, type ListenOptions, type SshGit,
} from '@prdash/mock-shared';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { createFixedClock, type MockClock } from './clock.js';
import { FaultSet, faultFromJson, parseFaultHeader, type Fault } from './faults.js';
import { repoSpecs } from './git-specs.js';
import { handleGraphql, isMutation } from './graphql.js';
import { paginate } from './paginate.js';
import { parseScenario, type Scenario } from './scenario.js';
import { searchPullRequests } from './search.js';
import {
  authedUserJson, checkRunJson, commitJson, fileJson, issueCommentJson, orgJson, prJson, protectionJson, repoJson,
  reviewCommentJson, reviewJson, ruleJsons, searchItemJson, statusJson, teamJson, userJson, type Ctx,
} from './shapes.js';
import { buildWorld, type World, type WorldRepo } from './world.js';
import { registerWrites } from './writes.js';

export interface MockGithubOptions {
  /** A scenario as JSON; validated here. */
  scenario: Scenario | unknown;
  /** Defaults to a fixed clock at the scenario's `now`. */
  clock?: MockClock;
  /** Faults active from the start; add and clear more at runtime on `mock.faults`. */
  faults?: readonly Fault[];
  /** How `latency` faults wait; tests inject a recorder. */
  sleep?: (ms: number) => Promise<void>;
  /** Where log lines go. Default: standard error. */
  logDestination?: LogDestination;
  logLevel?: LogLevel;
  /**
   * Back the repos with real git: bare repos built from the scenario (one branch per PR head), served over smart HTTP
   * at `/{owner}/{repo}.git`, with PR shas taken from them and merges done in them. Default off, so a test that
   * does not need a clone does not pay for one.
   */
  git?: boolean;
  /**
   * Also serve those repos over SSH (needs `git: true` and an OpenSSH `sshd` on the machine): `git clone` with
   * `mock.ssh.url('/org/repo.git')` and `mock.ssh.env()` runs the real `ssh` client against a real server, read-only.
   * Throws `SshUnavailableError` where there is no `sshd`. Default off.
   */
  ssh?: boolean;
  /** Where `/__mock/scenario` finds named scenarios. Default: `mocks/scenarios`. */
  scenarioDir?: string;
}

export interface MockGithub {
  app: FastifyInstance;
  /** The scenario's state now; it changes when a write lands and is replaced when the scenario is switched. */
  readonly world: World;
  faults: FaultSet;
  clock: MockClock;
  /** Every write received, applied or refused (also at `/__mock/writes`). */
  writeLog: WriteLog;
  /** Every request received, reads too (also at `/__mock/requests`). */
  requestLog: RequestLog;
  /** The git repos, when started with `git: true`. */
  readonly git: GitStore | undefined;
  /** The SSH server for those repos, when started with `ssh: true`. Its routes follow the scenario when it is switched. */
  readonly ssh: SshGit | undefined;
  /** Rebuilds the world from a scenario, as `POST /__mock/scenario` does. */
  loadScenario(scenario: unknown): void;
  /** Stops listening so a connect is refused, until `restore()` (or `forMs` passes). */
  refuse(forMs?: number): void;
  restore(): Promise<void>;
  /** Listens on loopback only (a bare port, or `{ host: '127.0.0.1', port }`). Port 0 picks a free port; returns the base URL. */
  listen(options?: number | ListenOptions): Promise<string>;
  close(): Promise<void>;
}

const RATE_LIMIT = 5000;
const WINDOW_MS = 3_600_000;
const GHES_PREFIX = '/api/v3';
const DOCS = 'https://docs.github.com/rest';

interface Rate { limit: number; remaining: number; used: number; reset: number }
interface ReqState { login?: string; token?: string; rate?: Rate; pageCap?: number; ghes: boolean; fault?: string }

interface Loaded { world: World; git: GitStore | undefined; faults: Fault[] }

/** The faults a scenario starts with: `faults.github` in the file. */
function scenarioFaults(scenario: Scenario): Fault[] {
  const section = scenario.faults;
  if (section === undefined) return [];
  const list = typeof section === 'object' && section !== null && !Array.isArray(section) ? (section as Record<string, unknown>)['github'] : undefined;
  if (list === undefined) return [];
  if (!Array.isArray(list)) throw new ScenarioError(['/faults/github: expected a list']);
  try {
    return list.flatMap(faultFromJson);
  } catch (e) {
    throw new ScenarioError([`/faults/github: ${e instanceof Error ? e.message : String(e)}`]);
  }
}

export async function createMockGithub(options: MockGithubOptions): Promise<MockGithub> {
  const scenarioDir = options.scenarioDir ?? SCENARIO_DIR;
  const load = (json: unknown): Loaded => {
    const parsed = parseScenario(json);
    const faults = scenarioFaults(parsed);
    const git = options.git === true ? openGitStore(repoSpecs(parsed)) : undefined;
    return { world: buildWorld(parsed, git), git, faults };
  };
  let cur = load(options.scenario);
  if (options.ssh === true && cur.git === undefined) throw new Error('ssh: true needs git: true: the SSH server serves the git repos.');
  /** What a client may ask for a repo by: `ssh://host/org/repo.git`, `git@host:org/repo.git` (no leading slash), with or without `.git`. */
  const sshAliases = (id: string): string[] => [`/${id}.git`, `${id}.git`, `/${id}`, id];
  const ssh = options.ssh === true && cur.git !== undefined ? await startSshGit({ routes: sshRoutes(cur.git, sshAliases) }) : undefined;
  const clock = options.clock ?? createFixedClock(cur.world.now);
  const faults = new FaultSet([...cur.faults, ...(options.faults ?? [])]);
  const writes = new WriteLog(clock);
  const requests = new RequestLog(clock);
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const log = createLoggerFactory({ destination: options.logDestination ?? process.stderr, level: options.logLevel ?? 'info' }).log('prdash:mocks:github');

  const app = Fastify({ logger: false, routerOptions: { ignoreTrailingSlash: true } });
  const listener = new LoopbackListener(app);
  // git sends its bodies as these types; the handlers want the bytes.
  app.addContentTypeParser(/^application\/x-git-/, { parseAs: 'buffer' }, (_req, body, done) => done(null, body));
  const state = new WeakMap<FastifyRequest, ReqState>();
  const windows = new Map<string, { start: number; used: number }>();
  const st = (req: FastifyRequest): ReqState => state.get(req) ?? { ghes: false };

  const pathOf = (req: FastifyRequest): string => req.url.split('?')[0] ?? '/';
  const GIT_PATH = /^\/[^/]+\/[^/]+\.git\/(?:info\/refs|git-upload-pack|git-receive-pack)$/;
  const isGitPath = (p: string): boolean => GIT_PATH.test(p);
  /** A POST that only reads: a GraphQL query, a git fetch. Everything else that is not a GET changes something. */
  const isReadOnlyPost = (req: FastifyRequest, path: string): boolean =>
    path === '/graphql' || path === '/api/graphql' ? !isMutation(req.body) : path.endsWith('/git-upload-pack');
  const stripPrefix = (p: string): string => (p === GHES_PREFIX || p.startsWith(`${GHES_PREFIX}/`) ? p.slice(GHES_PREFIX.length) || '/' : p);

  const windowFor = (token: string): { start: number; used: number } => {
    const now = clock.now();
    let w = windows.get(token);
    if (!w || now >= w.start + WINDOW_MS) {
      w = { start: now, used: 0 };
      windows.set(token, w);
    }
    return w;
  };
  const rateOf = (token: string, exhausted: boolean): Rate => {
    const w = windowFor(token);
    const used = exhausted ? RATE_LIMIT : w.used;
    return { limit: RATE_LIMIT, remaining: RATE_LIMIT - used, used, reset: Math.floor((w.start + WINDOW_MS) / 1000) };
  };

  const ctxOf = (req: FastifyRequest): Ctx => {
    const web = `http://${req.headers.host ?? 'localhost'}`;
    return { api: st(req).ghes ? `${web}${GHES_PREFIX}` : web, web, world: cur.world };
  };

  const fail = (reply: FastifyReply, status: number, message: string, extra: Record<string, unknown> = {}): FastifyReply =>
    reply.code(status).send({ message, documentation_url: DOCS, status: String(status), ...extra });
  const notFound = (reply: FastifyReply): FastifyReply => fail(reply, 404, 'Not Found');
  const unimplemented = (req: FastifyRequest, reply: FastifyReply): FastifyReply =>
    fail(reply, 501, `Mock GitHub does not implement ${req.method} ${pathOf(req)}`);

  // ---- every request: faults, auth, rate limit --------------------------------------------
  app.addHook('onRequest', async (req, reply) => {
    const path = pathOf(req);
    if (path.startsWith('/__mock/')) return undefined;
    const s: ReqState = { ghes: path === GHES_PREFIX || path.startsWith(`${GHES_PREFIX}/`) };
    state.set(req, s);
    const logical = stripPrefix(path);

    let header: Fault[] = [];
    const raw = req.headers['x-mock-fault'];
    if (typeof raw === 'string' && raw !== '') {
      try {
        header = parseFaultHeader(raw);
        s.fault = raw;
      } catch (e) {
        return fail(reply, 400, e instanceof Error ? e.message : String(e));
      }
    }

    // The network is down: nothing answers, so this comes before credentials, faults and the rest.
    const down = [...faults.take(logical, (f) => f.kind === 'offline'), ...header].find((f) => f.kind === 'offline');
    if (down?.kind === 'offline') {
      reply.hijack();
      req.raw.socket.destroy();
      if (down.mode === 'refused') listener.refuse(down.forMs ?? 5000);
      return reply;
    }

    // The API takes `Bearer` or `token`; git sends Basic with the token as the password.
    const git = isGitPath(path);
    const basic = git ? /^Basic (\S+)$/i.exec(String(req.headers.authorization ?? ''))?.[1] : undefined;
    const given = basic === undefined
      ? /^(?:Bearer|token) (\S+)$/i.exec(String(req.headers.authorization ?? ''))?.[1]
      : Buffer.from(basic, 'base64').toString('utf8').split(':').slice(1).join(':');
    const known = given === undefined ? undefined : cur.world.tokens.get(given);
    if (!known) {
      if (git) reply.header('www-authenticate', 'Basic realm="GitHub"');
      return fail(reply, 401, 'Bad credentials');
    }
    if (known.expiresAt !== null && clock.now() >= known.expiresAt) return fail(reply, 401, 'Bad credentials');
    s.login = known.login;
    s.token = known.value;

    const active = [...faults.take(logical, (f) => f.kind !== 'offline'), ...header].filter((f) => f.kind !== 'offline');
    for (const f of active) if (f.kind === 'latency') await sleep(f.ms);
    const cap = active.find((f) => f.kind === 'partial-pages');
    if (cap) s.pageCap = cap.perPage ?? 1;

    const isRateEndpoint = logical === '/rate_limit';
    const primary = active.find((f) => f.kind === 'primary-rate-limit');
    s.rate = rateOf(known.value, primary !== undefined);

    for (const f of active) {
      switch (f.kind) {
        case 'expired-token':
          return fail(reply, 401, 'Bad credentials');
        case 'sso-required': {
          if (f.org !== undefined && !logical.includes(`/${f.org}/`) && !logical.startsWith(`/orgs/${f.org}`)) break;
          const org = f.org ?? logical.split('/')[2] ?? 'org';
          reply.header('x-github-sso', `required; url=http://${req.headers.host ?? 'localhost'}/orgs/${org}/sso?authorization_request=mock`);
          return fail(reply, 403, 'Resource protected by organization SAML enforcement. You must grant your Personal Access token access to this organization.');
        }
        case 'primary-rate-limit':
          if (isRateEndpoint) break;
          return fail(reply, f.status ?? 403, `API rate limit exceeded for user ID ${cur.world.users.get(known.login)?.id ?? 0}.`);
        case 'secondary-rate-limit':
          if (isRateEndpoint) break;
          reply.header('retry-after', String(f.retryAfterSeconds ?? 60));
          return fail(reply, f.status ?? 403, 'You have exceeded a secondary rate limit. Please wait a few minutes before you try again.');
        case 'server-error':
          return fail(reply, f.status ?? 500, 'Server Error');
        default:
          break;
      }
    }

    if (!isRateEndpoint && !git) {
      windowFor(known.value).used += 1;
      s.rate = rateOf(known.value, false);
    }
    return undefined;
  });

  app.addHook('onSend', (req, reply, payload, done) => {
    const s = st(req);
    if (s.rate) {
      reply.header('x-ratelimit-limit', String(s.rate.limit));
      reply.header('x-ratelimit-remaining', String(s.rate.remaining));
      reply.header('x-ratelimit-used', String(s.rate.used));
      reply.header('x-ratelimit-reset', String(s.rate.reset));
      reply.header('x-ratelimit-resource', 'core');
    }
    if (s.token !== undefined) {
      const known = cur.world.tokens.get(s.token);
      reply.header('x-oauth-scopes', (known?.scopes ?? []).join(', '));
      // GitHub's own format: `2026-03-09 10:00:00 UTC`. A token with no expiry sends no header.
      if (known?.expiresAt !== null && known?.expiresAt !== undefined) reply.header('github-authentication-token-expiration', new Date(known.expiresAt).toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC'));
    }
    if (s.ghes) reply.header('x-github-enterprise-version', '3.12.0');
    done(null, payload);
  });

  app.addHook('onResponse', (req, reply, done) => {
    const s = st(req);
    const path = pathOf(req);
    if (!path.startsWith('/__mock/')) {
      const gql = req.method === 'POST' ? graphqlOf(req.body) : undefined;
      requests.record({
        method: req.method,
        url: req.url,
        status: reply.statusCode,
        latencyMs: Math.round(reply.elapsedTime),
        auth: authKindOf(req.headers.authorization),
        ...(s.login === undefined ? {} : { login: s.login }),
        ...(gql === undefined ? {} : { graphql: gql }),
      });
    }
    // A push is a write from its first request, the discovery GET.
    const push = isGitPath(path) && (path.endsWith('/git-receive-pack') || /(?:^|&)service=git-receive-pack(?:&|$)/.test(req.url.split('?')[1] ?? ''));
    if (push || isWrite(req.method, path, isReadOnlyPost(req, path))) {
      writes.record({
        method: req.method,
        url: req.url,
        status: reply.statusCode,
        ...(s.login === undefined ? {} : { login: s.login }),
        ...(typeof req.body === 'object' && req.body !== null && !Buffer.isBuffer(req.body) ? { body: req.body } : {}),
      });
    }
    withCorrelation(req.id, () =>
      log.info('mock.github.request', {
        method: req.method,
        path: pathOf(req),
        status: reply.statusCode,
        ...(s.login === undefined ? {} : { login: s.login }),
        ...(s.fault === undefined ? {} : { fault: s.fault }),
      }),
    );
    done();
  });

  app.setNotFoundHandler((req, reply) => unimplemented(req, reply));
  app.setErrorHandler((e, _req, reply) => {
    const status = (e as { statusCode?: unknown }).statusCode;
    if (typeof status === 'number' && status >= 400 && status < 500) return fail(reply, status, status === 400 ? 'Problems parsing JSON' : e instanceof Error ? e.message : String(e));
    return fail(reply, 500, e instanceof Error ? e.message : String(e));
  });

  // ---- routes, served at the root (GitHub.com) and under /api/v3 (Enterprise Server) -------
  const rest = (api: FastifyInstance, _opts: unknown, done: () => void): void => {
    const repoOf = (p: { owner: string; repo: string }): WorldRepo | undefined => cur.world.repo(p.owner, p.repo);
    type RepoParams = { Params: { owner: string; repo: string } };
    type PrParams = { Params: { owner: string; repo: string; number: string } };
    const prOf = (p: { owner: string; repo: string; number: string }) => {
      const repo = repoOf(p);
      const pr = repo?.prs.find((x) => String(x.number) === p.number);
      return repo && pr ? { repo, pr } : undefined;
    };

    registerWrites(api, {
      world: () => cur.world,
      git: () => cur.git,
      now: () => new Date(clock.now()).toISOString().replace(/\.\d{3}Z$/, 'Z'),
      login: (req) => st(req).login ?? '',
      ctxOf,
      fail,
    });

    api.get('/rate_limit', (req) => {
      const r = rateOf(st(req).token ?? '', st(req).rate?.remaining === 0);
      const bucket = { limit: r.limit, remaining: r.remaining, used: r.used, reset: r.reset };
      return { resources: { core: bucket, graphql: bucket, search: { limit: 30, remaining: 30, used: 0, reset: r.reset } }, rate: bucket };
    });

    api.get('/user', (req) => authedUserJson(ctxOf(req), st(req).login ?? ''));

    // The verified addresses: only with the `user:email` scope (GitHub answers 404 without it).
    api.get('/user/emails', (req, reply) => {
      const token = cur.world.tokens.get(st(req).token ?? '');
      if (token === undefined || !token.scopes.includes('user:email')) return notFound(reply);
      const user = cur.world.users.get(st(req).login ?? '');
      return user?.email == null ? [] : [{ email: user.email, primary: true, verified: true, visibility: user.emailPublic ? 'public' : 'private' }];
    });

    api.get('/user/orgs', (req, reply) => {
      const mine = [...cur.world.orgs.values()].filter((o) => o.teams.some((t) => t.members.includes(st(req).login ?? '')));
      const ctx = ctxOf(req);
      return paginate(req, reply, mine, st(req).pageCap).map((o) => orgJson(ctx, o));
    });

    // The teams the viewer is in, across organisations (`team-review-requested:` needs them).
    api.get('/user/teams', (req, reply) => {
      const me = st(req).login ?? '';
      const ctx = ctxOf(req);
      const mine = [...cur.world.orgs.values()].flatMap((o) => o.teams.filter((t) => t.members.includes(me)).map((t) => ({ o, t })));
      return paginate(req, reply, mine, st(req).pageCap).map(({ o, t }) => ({ ...teamJson(ctx, o, t), organization: orgJson(ctx, o) }));
    });

    // Pull requests by qualifier. The search API has its own, smaller allowance on GitHub; the mock counts it with the rest.
    api.get<{ Querystring: { q?: string; sort?: string; order?: string } }>('/search/issues', (req, reply) => {
      const found = searchPullRequests(cur.world, req.query.q ?? '', st(req).login ?? '');
      if ('error' in found) return fail(reply, 422, 'Validation Failed', { errors: [{ message: found.error, resource: 'Search', field: 'q', code: 'invalid' }] });
      const dir = req.query.order === 'asc' ? 1 : -1;
      const hits = [...found.hits].sort((a, b) => (Date.parse(a.pr.updatedAt) - Date.parse(b.pr.updatedAt) || a.pr.id - b.pr.id) * dir);
      const ctx = ctxOf(req);
      const items = paginate(req, reply, hits, st(req).pageCap).map((h) => searchItemJson(ctx, h.repo, h.pr));
      return { total_count: hits.length, incomplete_results: false, items };
    });

    // The repos the viewer owns, collaborates on, or reaches through an organisation, by `affiliation` (default: all three).
    api.get<{ Querystring: { affiliation?: string } }>('/user/repos', (req, reply) => {
      const me = st(req).login ?? '';
      const asked = (req.query.affiliation ?? 'owner,collaborator,organization_member').split(',').map((a) => a.trim());
      const inOrg = (org: string): boolean => cur.world.orgs.get(org)?.teams.some((t) => t.members.includes(me)) === true;
      const mine = cur.world.repos.filter(
        (r) =>
          (asked.includes('owner') && r.org === me) ||
          (asked.includes('collaborator') && r.collaborators.includes(me)) ||
          (asked.includes('organization_member') && inOrg(r.org)),
      );
      const ctx = ctxOf(req);
      return paginate(req, reply, mine, st(req).pageCap).map((r) => repoJson(ctx, r));
    });

    api.get<{ Params: { org: string } }>('/orgs/:org/repos', (req, reply) => {
      if (!cur.world.orgs.has(req.params.org)) return notFound(reply);
      const ctx = ctxOf(req);
      return paginate(req, reply, cur.world.repos.filter((r) => r.org === req.params.org), st(req).pageCap).map((r) => repoJson(ctx, r));
    });

    api.get<{ Params: { org: string } }>('/orgs/:org/teams', (req, reply) => {
      const org = cur.world.orgs.get(req.params.org);
      if (!org) return notFound(reply);
      const ctx = ctxOf(req);
      return paginate(req, reply, org.teams, st(req).pageCap).map((t) => teamJson(ctx, org, t));
    });

    api.get<{ Params: { org: string; slug: string } }>('/orgs/:org/teams/:slug', (req, reply) => {
      const org = cur.world.orgs.get(req.params.org);
      const team = org?.teams.find((t) => t.slug === req.params.slug);
      return org && team ? teamJson(ctxOf(req), org, team) : notFound(reply);
    });

    api.get<{ Params: { org: string; slug: string } }>('/orgs/:org/teams/:slug/members', (req, reply) => {
      const team = cur.world.orgs.get(req.params.org)?.teams.find((t) => t.slug === req.params.slug);
      if (!team) return notFound(reply);
      const ctx = ctxOf(req);
      return paginate(req, reply, team.members, st(req).pageCap).map((l) => userJson(ctx, l));
    });

    api.get<RepoParams>('/repos/:owner/:repo', (req, reply) => {
      const repo = repoOf(req.params);
      return repo ? repoJson(ctxOf(req), repo) : notFound(reply);
    });

    api.get<RepoParams & { Querystring: { state?: string; sort?: string; direction?: string; base?: string } }>('/repos/:owner/:repo/pulls', (req, reply) => {
      const repo = repoOf(req.params);
      if (!repo) return notFound(reply);
      const { state = 'open', sort = 'created', direction = 'desc', base } = req.query;
      const key = sort === 'updated' ? 'updatedAt' : 'createdAt';
      const prs = repo.prs
        .filter((p) => (state === 'all' ? true : p.state === state) && (base === undefined || p.baseRef === base))
        .sort((a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : a.number - b.number) * (direction === 'asc' ? 1 : -1));
      const ctx = ctxOf(req);
      return paginate(req, reply, prs, st(req).pageCap).map((p) => prJson(ctx, repo, p, false));
    });

    api.get<PrParams>('/repos/:owner/:repo/pulls/:number', (req, reply) => {
      const f = prOf(req.params);
      return f ? prJson(ctxOf(req), f.repo, f.pr, true) : notFound(reply);
    });

    api.get<PrParams>('/repos/:owner/:repo/pulls/:number/files', (req, reply) => {
      const f = prOf(req.params);
      if (!f) return notFound(reply);
      const ctx = ctxOf(req);
      return paginate(req, reply, f.pr.files, st(req).pageCap).map((x) => fileJson(ctx, f.repo, f.pr, x));
    });

    api.get<PrParams>('/repos/:owner/:repo/pulls/:number/commits', (req, reply) => {
      const f = prOf(req.params);
      if (!f) return notFound(reply);
      const ctx = ctxOf(req);
      const commits = f.pr.commitMessages.map((message, i) => ({ message, i }));
      return paginate(req, reply, commits, st(req).pageCap).map((x) => commitJson(ctx, f.repo, f.pr, x.message, x.i));
    });

    api.get<PrParams>('/repos/:owner/:repo/pulls/:number/reviews', (req, reply) => {
      const f = prOf(req.params);
      if (!f) return notFound(reply);
      const ctx = ctxOf(req);
      return paginate(req, reply, f.pr.reviews, st(req).pageCap).map((x) => reviewJson(ctx, f.repo, f.pr, x));
    });

    api.get<PrParams>('/repos/:owner/:repo/pulls/:number/comments', (req, reply) => {
      const f = prOf(req.params);
      if (!f) return notFound(reply);
      const ctx = ctxOf(req);
      return paginate(req, reply, f.pr.reviewComments, st(req).pageCap).map((x) => reviewCommentJson(ctx, f.repo, f.pr, x));
    });

    api.get<PrParams>('/repos/:owner/:repo/pulls/:number/requested_reviewers', (req, reply) => {
      const f = prOf(req.params);
      const org = f && cur.world.orgs.get(f.repo.org);
      if (!f || !org) return notFound(reply);
      const ctx = ctxOf(req);
      return {
        users: f.pr.requestedReviewers.map((l) => userJson(ctx, l)),
        teams: f.pr.requestedTeams.flatMap((slug) => {
          const t = org.teams.find((x) => x.slug === slug);
          return t ? [teamJson(ctx, org, t)] : [];
        }),
      };
    });

    api.get<PrParams>('/repos/:owner/:repo/issues/:number/comments', (req, reply) => {
      const f = prOf(req.params);
      if (!f) return notFound(reply);
      const ctx = ctxOf(req);
      return paginate(req, reply, f.pr.issueComments, st(req).pageCap).map((x) => issueCommentJson(ctx, f.repo, f.pr, x));
    });

    // The ref may hold slashes (a branch name), so match the tail by hand.
    api.get<{ Params: { owner: string; repo: string; '*': string } }>('/repos/:owner/:repo/commits/*', (req, reply) => {
      const tail = req.params['*'];
      const repo = repoOf(req.params);
      if (tail.endsWith('/status')) {
        if (!repo) return notFound(reply);
        const pr = cur.world.prForRef(repo, tail.slice(0, -'/status'.length));
        const ctx = ctxOf(req);
        const all = pr?.statuses ?? [];
        const rank: Record<string, number> = { failure: 3, error: 3, pending: 2, success: 1 };
        const worst = all.reduce((w, x) => ((rank[x.state] ?? 0) > (rank[w] ?? 0) ? x.state : w), 'success');
        const state = all.length === 0 ? 'pending' : worst === 'error' ? 'failure' : worst;
        const page = paginate(req, reply, all, st(req).pageCap);
        return { state, total_count: all.length, sha: pr?.headSha ?? tail.slice(0, -'/status'.length), statuses: pr ? page.map((x) => statusJson(ctx, repo, pr, x)) : [] };
      }
      if (!tail.endsWith('/check-runs')) return unimplemented(req, reply);
      if (!repo) return notFound(reply);
      const pr = cur.world.prForRef(repo, tail.slice(0, -'/check-runs'.length));
      const ctx = ctxOf(req);
      const all = pr?.checks ?? [];
      const runs = paginate(req, reply, all, st(req).pageCap);
      return { total_count: all.length, check_runs: pr ? runs.map((c) => checkRunJson(ctx, repo, pr, c)) : [] };
    });

    // Classic branch protection: only a repo admin sees it (403 otherwise), and a branch without any answers 404.
    api.get<{ Params: { owner: string; repo: string; '*': string } }>('/repos/:owner/:repo/branches/*', (req, reply) => {
      const tail = req.params['*'];
      if (!tail.endsWith('/protection')) return unimplemented(req, reply);
      const repo = repoOf(req.params);
      if (!repo) return notFound(reply);
      if (repo.protectionHidden) return fail(reply, 403, 'Resource not accessible by personal access token');
      if (repo.protection === null || repo.protection.branch !== tail.slice(0, -'/protection'.length)) return fail(reply, 404, 'Branch not protected');
      return protectionJson(ctxOf(req), repo);
    });

    // The rules rulesets put on a branch: readable by anyone who can read the repo.
    api.get<{ Params: { owner: string; repo: string; '*': string } }>('/repos/:owner/:repo/rules/branches/*', (req, reply) => {
      const repo = repoOf(req.params);
      if (!repo) return notFound(reply);
      return ruleJsons(repo, req.params['*']);
    });

    api.get<{ Params: { owner: string; repo: string; '*': string } }>('/repos/:owner/:repo/contents/*', (req, reply) => {
      const repo = repoOf(req.params);
      const path = req.params['*'];
      // A request for a PR's head (its sha or its branch) reads that PR's own files first; any other ref reads the repo's.
      const ref = (req.query as { ref?: string }).ref;
      const atHead = ref === undefined ? undefined : repo?.prs.find((p) => p.headSha === ref || p.headRef === ref);
      const text = atHead?.headFiles.get(path) ?? repo?.files.get(path);
      if (!repo || text === undefined) return notFound(reply);
      if (String(req.headers.accept ?? '').includes('application/vnd.github.raw')) {
        return reply.type('text/plain; charset=utf-8').send(text);
      }
      const ctx = ctxOf(req);
      const bytes = Buffer.from(text, 'utf8');
      return {
        type: 'file',
        encoding: 'base64',
        size: bytes.length,
        name: path.split('/').pop(),
        path,
        content: (bytes.toString('base64').match(/.{1,60}/g) ?? []).join('\n') + '\n',
        sha: bytes.length.toString(16).padStart(40, '0'),
        url: `${ctx.api}/repos/${repo.fullName}/contents/${path}`,
        html_url: `${ctx.web}/${repo.fullName}/blob/${repo.defaultBranch}/${path}`,
        download_url: `${ctx.web}/${repo.fullName}/raw/${repo.defaultBranch}/${path}`,
      };
    });

    done();
  };
  await app.register(rest);
  await app.register(rest, { prefix: GHES_PREFIX });

  // GraphQL lives at /graphql (GitHub.com) and /api/graphql (Enterprise Server).
  for (const url of ['/graphql', '/api/graphql']) {
    app.post(url, (req, reply) => {
      const res = handleGraphql(cur.world, req.body, st(req).login ?? '', new Date(clock.now()).toISOString().replace(/\.\d{3}Z$/, 'Z'));
      return reply.code(res.status).send(res.body);
    });
  }

  // ---- git over smart HTTP: /{owner}/{repo}.git, for clone and fetch ----------------------------
  const gitRoute = async (req: FastifyRequest<{ Params: { owner: string; repoGit: string } }>, reply: FastifyReply, subpath: string): Promise<unknown> => {
    const name = req.params.repoGit.slice(0, -'.git'.length);
    const repo = req.params.repoGit.endsWith('.git') ? cur.world.repo(req.params.owner, name) : undefined;
    if (!repo) return notFound(reply);
    if (subpath === '/git-receive-pack' || /(?:^|&)service=git-receive-pack(?:&|$)/.test(req.url.split('?')[1] ?? '')) {
      return fail(reply, 403, `Mock GitHub never accepts a push: ${repo.fullName} is read-only here.`);
    }
    if (cur.git?.has(repo.fullName) !== true) return fail(reply, 501, 'This mock was started without git repositories. Start it with git: true.');
    const query = req.url.split('?')[1] ?? '';
    if (!isGitFetch(subpath, query)) return notFound(reply);
    const res = await gitHttp(cur.git, repo.fullName, {
      method: req.method,
      subpath,
      query,
      headers: {
        'content-type': String(req.headers['content-type'] ?? '') || undefined,
        'git-protocol': typeof req.headers['git-protocol'] === 'string' ? req.headers['git-protocol'] : undefined,
        'content-encoding': typeof req.headers['content-encoding'] === 'string' ? req.headers['content-encoding'] : undefined,
      },
      ...(Buffer.isBuffer(req.body) ? { body: req.body } : {}),
    });
    for (const [k, v] of Object.entries(res.headers)) reply.header(k, v);
    return reply.code(res.status).send(res.body);
  };
  app.get('/:owner/:repoGit/info/refs', (req, reply) => gitRoute(req as never, reply, '/info/refs'));
  app.post('/:owner/:repoGit/git-upload-pack', (req, reply) => gitRoute(req as never, reply, '/git-upload-pack'));
  app.post('/:owner/:repoGit/git-receive-pack', (req, reply) => gitRoute(req as never, reply, '/git-receive-pack'));

  // ---- /__mock/*: writes log, scenario switch, faults ---------------------------------------------
  const apply = (next: Loaded): void => {
    const old = cur;
    cur = next;
    if (ssh !== undefined && next.git !== undefined) ssh.setRoutes(sshRoutes(next.git, sshAliases));
    old.git?.dispose();
    faults.clear();
    for (const f of next.faults) faults.add(f);
    writes.clear();
    requests.clear();
    windows.clear();
  };
  registerControl(app, {
    mock: 'github',
    writeLog: writes,
    requestLog: requests,
    scenario: {
      current: () => cur.world.name,
      names: () => scenarioNames(scenarioDir),
      switchTo: (input) => {
        apply(load('name' in input ? loadScenario(input.name, scenarioDir) : input.scenario));
        return Promise.resolve();
      },
    },
    faults: {
      list: () => faults.list(),
      add: (raw) => {
        for (const f of faultFromJson(raw)) {
          // Refusing connections drops the one that asked, so it waits a moment to let the answer out.
          if (f.kind === 'offline' && f.mode === 'refused' && f.times === undefined) setTimeout(() => listener.refuse(f.forMs ?? 5000), 50).unref();
          else faults.add(f);
        }
      },
      clear: () => faults.clear(),
    },
  });

  await app.ready();
  return {
    app,
    get world() { return cur.world; },
    get git() { return cur.git; },
    ssh,
    faults,
    clock,
    writeLog: writes,
    requestLog: requests,
    loadScenario: (scenario) => apply(load(scenario)),
    refuse: (forMs) => listener.refuse(forMs),
    restore: () => listener.restore(),
    async listen(options) {
      const url = await listener.listen(options);
      log.info('mock.github.listening', { url, scenario: cur.world.name });
      return url;
    },
    async close() {
      listener.dispose();
      await app.close();
      await ssh?.close();
      cur.git?.dispose();
    },
  };
}

export { parseScenario };
