import { createLoggerFactory, withCorrelation, type LogDestination, type LogLevel } from '@prdash/core';
import { LoopbackListener, SCENARIO_DIR, ScenarioError, RequestLog, WriteLog, authKindOf, graphqlOf, gitHttp, isGitFetch, isWrite, loadScenario, openGitStore, registerControl, scenarioNames, sshRoutes, startSshGit, type GitStore, type ListenOptions, type SshGit } from '@prdash/mock-shared';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { createFixedClock, type MockClock } from './clock.js';
import { FaultSet, faultFromJson, parseFaultHeader, type Fault } from './faults.js';
import { repoSpecs } from './git-specs.js';
import { BadRequest } from './paging.js';
import { type Ctx } from './shapes.js';
import { parseAdoScenario } from './scenario.js';
import { buildWorld, type World, type WorldProject, type WorldRepo } from './world.js';
import { ROUTE_GROUPS } from './routes/index.js';
import type { Call, Q, ReqState, RouteDeps, RouteOptions } from './routes/context.js';

export type Flavor = 'services' | 'server';

export interface MockAdoOptions {
  /** The whole scenario file as JSON; its `ado` section is validated here. */
  scenario: unknown;
  /** `services` (dev.azure.com style, api-version up to 7.1) or `server` (Azure DevOps Server 2022, up to 7.0). Default `services`. */
  flavor?: Flavor;
  /** Defaults to a fixed clock at the scenario's `now`. */
  clock?: MockClock;
  faults?: readonly Fault[];
  /** How `latency` faults wait; tests inject a recorder. */
  sleep?: (ms: number) => Promise<void>;
  /** Where log lines go. Default: standard error. */
  logDestination?: LogDestination;
  logLevel?: LogLevel;
  /**
   * Back the repos with real git: bare repos built from the scenario (one branch per PR source), served over smart HTTP
   * at `/{org}/{project}/_git/{repo}`, with PR commits taken from them and completions merged in them. Default off.
   */
  git?: boolean;
  /**
   * Also serve those repos over SSH (needs `git: true` and an OpenSSH `sshd` on the machine), under the paths Azure
   * DevOps uses: `v3/{org}/{project}/{repo}` (Services) and `/{org}/{project}/_git/{repo}` (Server). Read-only.
   * Throws `SshUnavailableError` where there is no `sshd`. Default off.
   */
  ssh?: boolean;
  /** Where `/__mock/scenario` finds named scenarios. Default: `mocks/scenarios`. */
  scenarioDir?: string;
}

export interface MockAdo {
  app: FastifyInstance;
  /** The scenario's state now; it changes when a write lands and is replaced when the scenario is switched. */
  readonly world: World;
  faults: FaultSet;
  clock: MockClock;
  flavor: Flavor;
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
  /** Listens on loopback only. Port 0 picks a free port; returns the base URL. */
  listen(options?: number | ListenOptions): Promise<string>;
  close(): Promise<void>;
}

const SERVICES_VERSIONS = ['5.0', '5.1', '6.0', '6.1', '7.0', '7.1'];
const SERVER_VERSIONS = ['5.0', '5.1', '6.0', '6.1', '7.0'];
const TYPE_BASE = 'Microsoft.VisualStudio.Services.WebApi';


interface Loaded { world: World; git: GitStore | undefined; faults: Fault[] }

/** The faults a scenario starts with: `faults.ado` in the file. */
function scenarioFaults(file: unknown): Fault[] {
  const section = typeof file === 'object' && file !== null ? (file as Record<string, unknown>)['faults'] : undefined;
  const list = typeof section === 'object' && section !== null && !Array.isArray(section) ? (section as Record<string, unknown>)['ado'] : undefined;
  if (list === undefined) return [];
  if (!Array.isArray(list)) throw new ScenarioError(['/faults/ado: expected a list']);
  try {
    return list.flatMap(faultFromJson);
  } catch (e) {
    throw new ScenarioError([`/faults/ado: ${e instanceof Error ? e.message : String(e)}`]);
  }
}

export async function createMockAdo(options: MockAdoOptions): Promise<MockAdo> {
  const scenarioDir = options.scenarioDir ?? SCENARIO_DIR;
  const load = (json: unknown): Loaded => {
    const parsed = parseAdoScenario(json);
    const faults = scenarioFaults(json);
    const git = options.git === true ? openGitStore(repoSpecs(parsed)) : undefined;
    return { world: buildWorld(parsed, git), git, faults };
  };
  let cur = load(options.scenario);
  if (options.ssh === true && cur.git === undefined) throw new Error('ssh: true needs git: true: the SSH server serves the git repos.');
  // A repo is `project/name` in the store; a client asks for it by org too: Services' `v3/org/project/repo`, Server's `/org/project/_git/repo`.
  const sshAliases = (world: () => World) => (id: string): string[] => {
    const [project = '', ...rest] = id.split('/');
    const repo = rest.join('/');
    const org = world().org;
    return [`v3/${org}/${project}/${repo}`, `/v3/${org}/${project}/${repo}`, `${org}/${project}/_git/${repo}`, `/${org}/${project}/_git/${repo}`];
  };
  const ssh = options.ssh === true && cur.git !== undefined ? await startSshGit({ routes: sshRoutes(cur.git, sshAliases(() => cur.world)) }) : undefined;
  const flavor = options.flavor ?? 'services';
  const versions = flavor === 'services' ? SERVICES_VERSIONS : SERVER_VERSIONS;
  const latest = versions.at(-1) ?? '7.0';
  const clock = options.clock ?? createFixedClock(cur.world.now);
  const faults = new FaultSet([...cur.faults, ...(options.faults ?? [])]);
  const writes = new WriteLog(clock);
  const requests = new RequestLog(clock);
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const log = createLoggerFactory({ destination: options.logDestination ?? process.stderr, level: options.logLevel ?? 'info' }).log('prdash:mocks:ado');

  const app = Fastify({ logger: false, routerOptions: { ignoreTrailingSlash: true } });
  const listener = new LoopbackListener(app);
  // git sends its bodies as these types; the handlers want the bytes. Some clients send a PATCH as json-patch.
  app.addContentTypeParser(/^application\/x-git-/, { parseAs: 'buffer' }, (_req, body, done) => done(null, body));
  app.addContentTypeParser('application/json-patch+json', { parseAs: 'string' }, (_req, body, done) => {
    try {
      done(null, JSON.parse(String(body)));
    } catch {
      done(Object.assign(new Error('Problems parsing JSON'), { statusCode: 400 }), undefined);
    }
  });
  const state = new WeakMap<FastifyRequest, ReqState>();
  const st = (req: FastifyRequest): ReqState => state.get(req) ?? {};
  const GIT_PATH = /^\/[^/]+\/[^/]+\/_git\/[^/]+\/(?:info\/refs|git-upload-pack|git-receive-pack)$/;
  const isGitPath = (p: string): boolean => GIT_PATH.test(p);
  const pathOf = (req: FastifyRequest): string => req.url.split('?')[0] ?? '/';
  const ctxOf = (req: FastifyRequest): Ctx => ({ base: `http://${req.headers.host ?? 'localhost'}`, world: cur.world });

  // ---- errors, shaped like the service's -------------------------------------------------
  const fail = (reply: FastifyReply, status: number, message: string, typeKey = 'VssServiceException'): FastifyReply =>
    reply.code(status).send({
      $id: '1', innerException: null, message, typeName: `${TYPE_BASE}.${typeKey}, ${TYPE_BASE}`, typeKey, errorCode: 0, eventId: 3000,
    });
  const unauthorized = (reply: FastifyReply, detail = ''): FastifyReply =>
    reply.header('www-authenticate', 'Basic realm="mock-ado"').code(401).send({
      $id: '1', innerException: null,
      message: `TF400813: The user '' is not authorized to access this resource.${detail}`,
      typeName: 'Microsoft.TeamFoundation.Framework.Server.InvalidAccessException, Microsoft.TeamFoundation.Framework.Server',
      typeKey: 'InvalidAccessException', errorCode: 0, eventId: 3000,
    });
  const throttled = (reply: FastifyReply, seconds: number): FastifyReply =>
    reply
      .header('retry-after', String(seconds))
      .header('x-ratelimit-resource', 'Git')
      .header('x-ratelimit-delay', String(seconds))
      .header('x-ratelimit-limit', '200')
      .header('x-ratelimit-remaining', '0')
      .header('x-ratelimit-reset', String(Math.floor(clock.now() / 1000) + seconds))
      .code(429)
      .send({
        $id: '1', innerException: null,
        message: "TF400733: The request has been canceled: Request was blocked due to exceeding usage of resource 'Git' in namespace ''.",
        typeName: 'Microsoft.TeamFoundation.Framework.Server.RequestBlockedException, Microsoft.TeamFoundation.Framework.Server',
        typeKey: 'RequestBlockedException', errorCode: 0, eventId: 3000,
      });
  const noPr = (reply: FastifyReply): FastifyReply =>
    fail(reply, 404, 'TF401180: The requested pull request was not found.', 'GitPullRequestNotFoundException');
  const noRepo = (reply: FastifyReply, key: string): FastifyReply =>
    fail(reply, 404, `TF401019: The Git repository with name or identifier ${key} does not exist or you do not have permissions for the operation you are attempting.`, 'GitRepositoryNotFoundException');
  const notFound = (reply: FastifyReply, what: string): FastifyReply => fail(reply, 404, `${what} was not found.`, 'ResourceNotFoundException');
  const unimplemented = (req: FastifyRequest, reply: FastifyReply): FastifyReply =>
    fail(reply, 501, `Mock Azure DevOps does not implement ${req.method} ${pathOf(req)}`, 'MockNotImplementedException');

  // ---- api-version -----------------------------------------------------------------------
  function versionProblem(req: FastifyRequest, preview: boolean): { status: number; message: string; key: string } | undefined {
    const q = req.query as Q;
    const viaAccept = /api-version=([^;,\s]+)/i.exec(String(req.headers.accept ?? ''))?.[1];
    const requested = q['api-version'] ?? viaAccept;
    if (requested === undefined || requested === '') {
      return {
        status: 400, key: 'VssInvalidApiResourceVersionException',
        message: `No api-version was supplied for the "${req.method}" request. The version must be supplied either as part of the Content-Type header or as a query parameter.`,
      };
    }
    const m = /^(\d+\.\d+)(-preview(?:\.\d+)?)?$/.exec(requested);
    if (!m?.[1] || !versions.includes(m[1])) {
      return {
        status: 400, key: 'VssVersionOutOfRangeException',
        message: `The requested version "${requested}" of the resource is not supported. The latest REST API version this server supports is "${latest}".`,
      };
    }
    if (preview && m[2] === undefined) {
      return {
        status: 400, key: 'VssInvalidPreviewVersionException',
        message: `The requested version "${requested}" of the resource is under preview. The -preview flag must be supplied in the api-version for such requests. For example: "${requested}-preview"`,
      };
    }
    return undefined;
  }

  // ---- every request: auth, faults ---------------------------------------------------------
  app.addHook('onRequest', async (req, reply) => {
    const s: ReqState = {};
    state.set(req, s);
    if (pathOf(req).startsWith('/__mock/')) return undefined;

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
    const down = [...faults.take(pathOf(req), (f) => f.kind === 'offline'), ...header].find((f) => f.kind === 'offline');
    if (down?.kind === 'offline') {
      reply.hijack();
      req.raw.socket.destroy();
      if (down.mode === 'refused') listener.refuse(down.forMs ?? 5000);
      return reply;
    }

    const authorization = req.headers.authorization;
    if (authorization === undefined) {
      // git asks for credentials the way git expects: a 401 with a Basic challenge.
      if (flavor === 'server' || isGitPath(pathOf(req))) return unauthorized(reply);
      // The hosted service redirects an unauthenticated API call to its sign-in page and answers 203.
      return reply
        .header('x-tfs-fedauthredirect', `http://${req.headers.host ?? 'localhost'}/_signin?realm=mock`)
        .type('text/html; charset=utf-8')
        .code(203)
        .send('<html><head><title>Sign In</title></head><body>Sign in to continue.</body></html>');
    }
    const basic = /^Basic (\S+)$/i.exec(authorization);
    const decoded = basic?.[1] === undefined ? '' : Buffer.from(basic[1], 'base64').toString('utf8');
    const pat = decoded.includes(':') ? decoded.slice(decoded.indexOf(':') + 1) : undefined;
    const bearer = /^Bearer (\S+)$/i.exec(authorization)?.[1];
    const token = cur.world.tokens.get(pat ?? bearer ?? '');
    // A PAT goes as Basic and a command-line login's token as Bearer; each scheme is refused for the other kind.
    if (!token || (bearer !== undefined && !token.bearerOnly) || (pat !== undefined && token.bearerOnly)) return unauthorized(reply);
    if (token.expiresAt !== null && clock.now() >= token.expiresAt) return unauthorized(reply, ' The personal access token has expired.');
    s.login = token.identity;

    const active = [...faults.take(pathOf(req), (f) => f.kind !== 'offline'), ...header].filter((f) => f.kind !== 'offline');
    for (const f of active) if (f.kind === 'latency') await sleep(f.ms);
    const cap = active.find((f) => f.kind === 'partial-pages');
    if (cap) s.pageCap = cap.perPage ?? 1;
    for (const f of active) {
      switch (f.kind) {
        case 'expired-token': return unauthorized(reply, ' The personal access token has expired.');
        case 'throttle': return throttled(reply, f.retryAfterSeconds ?? 30);
        case 'server-error': return fail(reply, f.status ?? 500, 'An unexpected error has occurred.', 'ServerErrorException');
        default: break;
      }
    }
    return undefined;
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
    if (push || isWrite(req.method, path, path.endsWith('/git-upload-pack'))) {
      writes.record({
        method: req.method,
        url: req.url,
        status: reply.statusCode,
        ...(s.login === undefined ? {} : { login: s.login }),
        ...(typeof req.body === 'object' && req.body !== null && !Buffer.isBuffer(req.body) ? { body: req.body } : {}),
      });
    }
    withCorrelation(req.id, () =>
      log.info('mock.ado.request', {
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
    if (e instanceof BadRequest) return fail(reply, 400, e.message, 'ArgumentException');
    const status = (e as { statusCode?: unknown }).statusCode;
    if (typeof status === 'number' && status >= 400 && status < 500) return fail(reply, status, e instanceof Error ? e.message : String(e), 'ArgumentException');
    return fail(reply, 500, e instanceof Error ? e.message : String(e), 'ServerErrorException');
  });

  // ---- routes: /{org}/_apis/... and /{org}/{project}/_apis/... -------------------------------
  function route(path: string, handler: (c: Call) => unknown, o: RouteOptions = {}, method: 'get' | 'post' | 'put' | 'patch' | 'delete' = 'get'): void {
    const wrapped = async (req: FastifyRequest, reply: FastifyReply): Promise<unknown> => {
      const params = req.params as Record<string, string>;
      if ((params['org'] ?? '').toLowerCase() !== cur.world.org.toLowerCase()) return notFound(reply, `The organization or collection "${params['org']}"`);
      let project: WorldProject | undefined;
      if (params['project'] !== undefined) {
        project = cur.world.project(params['project']);
        if (!project) {
          return fail(reply, 404, `TF200016: The following project does not exist: ${params['project']}. Verify that the name of the project is correct and that the project exists on the specified Azure DevOps Server instance.`, 'ProjectDoesNotExistWithNameException');
        }
      }
      if (!o.noVersion) {
        const p = versionProblem(req, o.preview === true);
        if (p) return fail(reply, p.status, p.message, p.key);
      }
      return handler({ req, reply, project, params, q: req.query as Q, ctx: ctxOf(req), cap: st(req).pageCap });
    };
    // The service matches resource names case-insensitively; clients use both spellings.
    const spellings = new Set<string>();
    for (const a of [path, path.replaceAll('pullRequests', 'pullrequests')]) for (const b of [a, a.replaceAll('workitems', 'workItems')]) spellings.add(b);
    for (const p of spellings) {
      app[method](`/:org/_apis${p}`, wrapped);
      if (o.orgOnly !== true) app[method](`/:org/:project/_apis${p}`, wrapped);
    }
  }
  const list = <T>(value: readonly T[]): { count: number; value: readonly T[] } => ({ count: value.length, value });

  const repoIn = (project: WorldProject | undefined, key: string | undefined): WorldRepo | undefined => (key === undefined ? undefined : cur.world.repo(key, project));
  const projectsOf = (p: WorldProject | undefined): WorldProject[] => (p ? [p] : cur.world.projects);
  // Each API area's routes are a file in routes/ (ADR-0025), listed by a generated index; they read the current world through `cur`, which follows a scenario switch.
  const routeDeps: RouteDeps = {
    route,
    list,
    cur: { get world() { return cur.world; }, get git() { return cur.git; } },
    st,
    ctxOf,
    fail,
    notFound,
    noPr,
    noRepo,
    repoIn,
    projectsOf,
    unauthorized,
    unimplemented,
    clock,
    flavor,
    now: () => new Date(clock.now()).toISOString().replace(/\.\d{3}Z$/, 'Z'),
  };
  for (const group of ROUTE_GROUPS) group(routeDeps);

  // ---- git over smart HTTP: /{org}/{project}/_git/{repo}, for clone and fetch ---------------------
  const gitRoute = async (req: FastifyRequest, reply: FastifyReply, subpath: string): Promise<unknown> => {
    const params = req.params as { org: string; project: string; repo: string };
    const project = params.org.toLowerCase() === cur.world.org.toLowerCase() ? cur.world.project(params.project) : undefined;
    const repo = project ? cur.world.repo(params.repo, project) : undefined;
    if (!project || !repo) return noRepo(reply, params.repo);
    const query = req.url.split('?')[1] ?? '';
    if (subpath === '/git-receive-pack' || /(?:^|&)service=git-receive-pack(?:&|$)/.test(query)) {
      return fail(reply, 403, `TF401019: Mock Azure DevOps never accepts a push: ${repo.name} is read-only here.`, 'GitRepositoryAccessException');
    }
    const key = `${project.name}/${repo.name}`;
    if (cur.git?.has(key) !== true) return fail(reply, 501, 'This mock was started without git repositories. Start it with git: true.', 'MockNotImplementedException');
    if (!isGitFetch(subpath, query)) return noRepo(reply, repo.name);
    const res = await gitHttp(cur.git, key, {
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
  app.get('/:org/:project/_git/:repo/info/refs', (req, reply) => gitRoute(req, reply, '/info/refs'));
  app.post('/:org/:project/_git/:repo/git-upload-pack', (req, reply) => gitRoute(req, reply, '/git-upload-pack'));
  app.post('/:org/:project/_git/:repo/git-receive-pack', (req, reply) => gitRoute(req, reply, '/git-receive-pack'));

  // ---- /__mock/*: writes log, scenario switch, faults ---------------------------------------------
  const apply = (next: Loaded): void => {
    const old = cur;
    cur = next;
    if (ssh !== undefined && next.git !== undefined) ssh.setRoutes(sshRoutes(next.git, sshAliases(() => cur.world)));
    old.git?.dispose();
    faults.clear();
    for (const f of next.faults) faults.add(f);
    writes.clear();
    requests.clear();
  };
  registerControl(app, {
    mock: 'ado',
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
    flavor,
    writeLog: writes,
    requestLog: requests,
    loadScenario: (scenario) => apply(load(scenario)),
    refuse: (forMs) => listener.refuse(forMs),
    restore: () => listener.restore(),
    async listen(options) {
      const url = await listener.listen(options);
      log.info('mock.ado.listening', { url, scenario: cur.world.name, flavor });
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
