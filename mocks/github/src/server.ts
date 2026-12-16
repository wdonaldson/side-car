import { createLoggerFactory, withCorrelation, type LogDestination, type LogLevel } from '@prdash/core';
import { resolveListen, type ListenOptions } from '@prdash/mock-shared';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { createFixedClock, type MockClock } from './clock.js';
import { FaultSet, parseFaultHeader, type Fault } from './faults.js';
import { handleGraphql } from './graphql.js';
import { paginate } from './paginate.js';
import { parseScenario, type Scenario } from './scenario.js';
import {
  authedUserJson, checkRunJson, fileJson, issueCommentJson, orgJson, prJson, repoJson,
  reviewCommentJson, reviewJson, teamJson, userJson, type Ctx,
} from './shapes.js';
import { buildWorld, type World, type WorldRepo } from './world.js';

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
}

export interface MockGithub {
  app: FastifyInstance;
  world: World;
  faults: FaultSet;
  clock: MockClock;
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

export async function createMockGithub(options: MockGithubOptions): Promise<MockGithub> {
  const world = buildWorld(options.scenario);
  const clock = options.clock ?? createFixedClock(world.now);
  const faults = new FaultSet(options.faults);
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const log = createLoggerFactory({ destination: options.logDestination ?? process.stderr, level: options.logLevel ?? 'info' }).log('prdash:mocks:github');

  const app = Fastify({ logger: false, routerOptions: { ignoreTrailingSlash: true } });
  const state = new WeakMap<FastifyRequest, ReqState>();
  const windows = new Map<string, { start: number; used: number }>();
  const st = (req: FastifyRequest): ReqState => state.get(req) ?? { ghes: false };

  const pathOf = (req: FastifyRequest): string => req.url.split('?')[0] ?? '/';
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
    return { api: st(req).ghes ? `${web}${GHES_PREFIX}` : web, web, world };
  };

  const fail = (reply: FastifyReply, status: number, message: string, extra: Record<string, unknown> = {}): FastifyReply =>
    reply.code(status).send({ message, documentation_url: DOCS, status: String(status), ...extra });
  const notFound = (reply: FastifyReply): FastifyReply => fail(reply, 404, 'Not Found');
  const unimplemented = (req: FastifyRequest, reply: FastifyReply): FastifyReply =>
    fail(reply, 501, `Mock GitHub does not implement ${req.method} ${pathOf(req)}`);

  // ---- every request: faults, auth, rate limit --------------------------------------------
  app.addHook('onRequest', async (req, reply) => {
    const path = pathOf(req);
    if (path === '/__mock/health') return undefined;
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

    const auth = /^(?:Bearer|token) (\S+)$/i.exec(String(req.headers.authorization ?? ''));
    const known = auth?.[1] === undefined ? undefined : world.tokens.get(auth[1]);
    if (!known) return fail(reply, 401, 'Bad credentials');
    s.login = known.login;
    s.token = known.value;

    const active = [...faults.take(logical), ...header];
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
          return fail(reply, f.status ?? 403, `API rate limit exceeded for user ID ${world.users.get(known.login)?.id ?? 0}.`);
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

    if (!isRateEndpoint) {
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
    if (s.ghes) reply.header('x-github-enterprise-version', '3.12.0');
    done(null, payload);
  });

  app.addHook('onResponse', (req, reply, done) => {
    const s = st(req);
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

  // ---- routes, served at the root (GitHub.com) and under /api/v3 (Enterprise Server) -------
  const rest = (api: FastifyInstance, _opts: unknown, done: () => void): void => {
    const repoOf = (p: { owner: string; repo: string }): WorldRepo | undefined => world.repo(p.owner, p.repo);
    type RepoParams = { Params: { owner: string; repo: string } };
    type PrParams = { Params: { owner: string; repo: string; number: string } };
    const prOf = (p: { owner: string; repo: string; number: string }) => {
      const repo = repoOf(p);
      const pr = repo?.prs.find((x) => String(x.number) === p.number);
      return repo && pr ? { repo, pr } : undefined;
    };

    api.get('/rate_limit', (req) => {
      const r = rateOf(st(req).token ?? '', st(req).rate?.remaining === 0);
      const bucket = { limit: r.limit, remaining: r.remaining, used: r.used, reset: r.reset };
      return { resources: { core: bucket, graphql: bucket, search: { limit: 30, remaining: 30, used: 0, reset: r.reset } }, rate: bucket };
    });

    api.get('/user', (req) => authedUserJson(ctxOf(req), st(req).login ?? ''));

    api.get('/user/orgs', (req, reply) => {
      const mine = [...world.orgs.values()].filter((o) => o.teams.some((t) => t.members.includes(st(req).login ?? '')));
      const ctx = ctxOf(req);
      return paginate(req, reply, mine, st(req).pageCap).map((o) => orgJson(ctx, o));
    });

    api.get<{ Params: { org: string } }>('/orgs/:org/repos', (req, reply) => {
      if (!world.orgs.has(req.params.org)) return notFound(reply);
      const ctx = ctxOf(req);
      return paginate(req, reply, world.repos.filter((r) => r.org === req.params.org), st(req).pageCap).map((r) => repoJson(ctx, r));
    });

    api.get<{ Params: { org: string } }>('/orgs/:org/teams', (req, reply) => {
      const org = world.orgs.get(req.params.org);
      if (!org) return notFound(reply);
      const ctx = ctxOf(req);
      return paginate(req, reply, org.teams, st(req).pageCap).map((t) => teamJson(ctx, org, t));
    });

    api.get<{ Params: { org: string; slug: string } }>('/orgs/:org/teams/:slug', (req, reply) => {
      const org = world.orgs.get(req.params.org);
      const team = org?.teams.find((t) => t.slug === req.params.slug);
      return org && team ? teamJson(ctxOf(req), org, team) : notFound(reply);
    });

    api.get<{ Params: { org: string; slug: string } }>('/orgs/:org/teams/:slug/members', (req, reply) => {
      const team = world.orgs.get(req.params.org)?.teams.find((t) => t.slug === req.params.slug);
      if (!team) return notFound(reply);
      const ctx = ctxOf(req);
      return paginate(req, reply, team.members, st(req).pageCap).map((l) => userJson(ctx, l));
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
      const org = f && world.orgs.get(f.repo.org);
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
      if (!tail.endsWith('/check-runs')) return unimplemented(req, reply);
      const repo = repoOf(req.params);
      if (!repo) return notFound(reply);
      const pr = world.prForRef(repo, tail.slice(0, -'/check-runs'.length));
      const ctx = ctxOf(req);
      const all = pr?.checks ?? [];
      const runs = paginate(req, reply, all, st(req).pageCap);
      return { total_count: all.length, check_runs: pr ? runs.map((c) => checkRunJson(ctx, repo, pr, c)) : [] };
    });

    api.get<{ Params: { owner: string; repo: string; '*': string } }>('/repos/:owner/:repo/contents/*', (req, reply) => {
      const repo = repoOf(req.params);
      const path = req.params['*'];
      const text = repo?.files.get(path);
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

  // Not part of the GitHub API: lets a launcher check the mock is up. No token, no faults, no rate limit.
  app.get('/__mock/health', () => ({ ok: true, mock: 'github', scenario: world.name }));

  // GraphQL lives at /graphql (GitHub.com) and /api/graphql (Enterprise Server).
  for (const url of ['/graphql', '/api/graphql']) {
    app.post(url, (req, reply) => {
      const res = handleGraphql(world, req.body);
      return reply.code(res.status).send(res.body);
    });
  }

  await app.ready();
  let server: string | undefined;
  return {
    app,
    world,
    faults,
    clock,
    async listen(options) {
      await app.listen(resolveListen(options));
      const addr = app.server.address();
      server = typeof addr === 'object' && addr ? `http://127.0.0.1:${addr.port}` : '';
      log.info('mock.github.listening', { url: server, scenario: world.name });
      return server;
    },
    close: () => app.close(),
  };
}

export { parseScenario };
