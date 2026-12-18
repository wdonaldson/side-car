import { createLoggerFactory, withCorrelation, type LogDestination, type LogLevel } from '@prdash/core';
import {
  LoopbackListener, SCENARIO_DIR, ScenarioError, RequestLog, WriteLog, authKindOf, graphqlOf, gitHttp, isGitFetch, isWrite, loadScenario, openGitStore, registerControl, scenarioNames,
  sshRoutes, startSshGit, type GitStore, type ListenOptions, type SshGit,
} from '@prdash/mock-shared';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { createFixedClock, type MockClock } from './clock.js';
import { FaultSet, faultFromJson, parseFaultHeader, type Fault } from './faults.js';
import { repoSpecs } from './git-specs.js';
import { BadRequest, continuation, topSkip, topSkipWindow } from './paging.js';
import { POLICY_TYPES } from './policies.js';
import {
  applicablePolicies, artifactId, changeJson, commentJson, commitJson, evaluationJson, identityJson, iterationJson,
  policyConfigJson, prJson, projectJson, repoJson, reviewerJson, graphGroupJson, groupDescriptor, idOfDescriptor, identityRef, projectDescriptor, teamIdentityJson, teamJson, teamMemberJson, threadJson, workItemJson, type Ctx,
} from './shapes.js';
import { parseAdoScenario } from './scenario.js';
import { buildWorld, type World, type WorldPr, type WorldProject, type WorldRepo } from './world.js';
import { writeHandlers, type WriteCall } from './writes.js';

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
const PR_STATUSES = ['active', 'abandoned', 'completed', 'all'];
const TYPE_BASE = 'Microsoft.VisualStudio.Services.WebApi';

interface ReqState { login?: string; fault?: string; pageCap?: number }
type Q = Record<string, string | undefined>;
interface Call { req: FastifyRequest; reply: FastifyReply; project: WorldProject | undefined; params: Record<string, string>; q: Q; ctx: Ctx; cap: number | undefined }
interface RouteOptions { preview?: boolean; noVersion?: boolean; orgOnly?: boolean }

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

  // --- who am I, identities
  route('/connectionData', ({ ctx, req }) => {
    const me = identityJson(ctx, st(req).login ?? '');
    return {
      authenticatedUser: me, authorizedUser: me,
      instanceId: cur.world.orgId, deploymentId: cur.world.orgId, deploymentType: flavor === 'services' ? 'hosted' : 'onPremises',
      locationServiceData: { serviceOwner: '00025394-6065-48ca-87d9-7f5672854ef7', defaultAccessMappingMoniker: 'PublicAccessMapping', lastChangeId: 1, lastChangeId64: 1 },
    };
  }, { noVersion: true, orgOnly: true });

  route('/identities', ({ ctx, q, reply }) => {
    // The real service answers `descriptors=` with identity descriptors (`Microsoft.IdentityModel.Claims.ClaimsIdentity;...`), and for a Graph
    // subject descriptor (`aad.`, `msa.`, `vssgp.`, `svc.`) it answers 200 with a `null` in that place, not an error and not the identity.
    // `subjectDescriptors=` is the one that takes those.
    const nulls = q['descriptors']?.split(',').filter((x) => x !== '' && !x.includes(';'));
    if (nulls !== undefined && nulls.length > 0 && q['identityIds'] === undefined && q['subjectDescriptors'] === undefined) return list(nulls.map(() => null));
    const ids = (q['identityIds']?.split(',') ?? (q['subjectDescriptors'] === undefined ? undefined : q['subjectDescriptors'].split(',').map(idOfDescriptor)))?.filter((x) => x !== '');
    const text = q['filterValue']?.toLowerCase();
    if (ids === undefined && text === undefined) return fail(reply, 400, 'Specify identityIds, subjectDescriptors or searchFilter and filterValue.', 'ArgumentException');
    const people = [...cur.world.identities.values()]
      .filter((i) => (ids ? ids.includes(i.id) : `${i.displayName} ${i.uniqueName}`.toLowerCase().includes(text ?? '')))
      .map((i) => identityJson(ctx, i.key));
    const groups = ids === undefined ? [] : cur.world.projects.flatMap((p) => [...p.teams, ...p.groups].filter((t) => ids.includes(t.id)).map((t) => teamIdentityJson(ctx, p, t)));
    return list([...people, ...groups]);
  }, { preview: true, orgOnly: true });

  // --- the Graph API (hosted service only; a PAT without the identity scope is refused)
  const graphRefused = (req: FastifyRequest, reply: FastifyReply): FastifyReply | undefined => {
    if (flavor !== 'services') return notFound(reply, 'The Graph API');
    const me = st(req).login;
    return [...cur.world.tokens.values()].some((t) => t.identity === me && t.noGraph)
      ? fail(reply, 403, 'VS403283: The personal access token does not have the Graph (Identity) read scope needed for this request.', 'UnauthorizedRequestException')
      : undefined;
  };
  route('/graph/descriptors/:storageKey', ({ params, req, reply }) => {
    const refused = graphRefused(req, reply);
    if (refused) return refused;
    const key = params['storageKey'] ?? '';
    const known = cur.world.projects.some((p) => p.id === key || [...p.teams, ...p.groups].some((g) => g.id === key)) || [...cur.world.identities.values()].some((i) => i.id === key);
    return known ? { value: projectDescriptor(key) } : notFound(reply, `The storage key "${key}"`);
  }, { preview: true, orgOnly: true });
  route('/graph/groups', ({ q, req, reply, ctx }) => {
    const refused = graphRefused(req, reply);
    if (refused) return refused;
    const scope = q['scopeDescriptor'];
    const inScope = cur.world.projects.filter((p) => scope === undefined || projectDescriptor(p.id) === scope);
    return list(inScope.flatMap((p) => [...p.teams, ...p.groups].map((g) => graphGroupJson(ctx, p, g))));
  }, { preview: true, orgOnly: true });
  route('/graph/memberships/:descriptor', ({ params, q, req, reply }) => {
    const refused = graphRefused(req, reply);
    if (refused) return refused;
    if (q['direction'] !== 'down') return fail(reply, 400, 'The mock answers direction=down only.', 'ArgumentException');
    const id = idOfDescriptor(params['descriptor'] ?? '');
    const g = cur.world.projects.flatMap((p) => [...p.teams, ...p.groups]).find((x) => x.id === id);
    if (!g) return notFound(reply, `The group "${params['descriptor']}"`);
    const people = g.members.map((m) => ({ containerDescriptor: groupDescriptor(g.id), memberDescriptor: identityRef(ctxOf(req), m)['descriptor'] }));
    const nested = g.memberGroupIds.map((n) => ({ containerDescriptor: groupDescriptor(g.id), memberDescriptor: groupDescriptor(n) }));
    return list([...people, ...nested]);
  }, { preview: true, orgOnly: true });

  // --- projects and teams
  route('/projects', ({ req, reply, ctx, cap }) => {
    const page = continuation(req, reply, cur.world.projects, cap);
    return list(page.map((p) => projectJson(ctx, p)));
  }, { orgOnly: true });
  const projectOf = (key: string | undefined): WorldProject | undefined => (key === undefined ? undefined : cur.world.project(key));
  route('/projects/:projectId', ({ params, reply, ctx }) => {
    const p = projectOf(params['projectId']);
    return p ? projectJson(ctx, p) : fail(reply, 404, `TF200016: The following project does not exist: ${params['projectId']}.`, 'ProjectDoesNotExistWithNameException');
  }, { orgOnly: true });
  route('/projects/:projectId/teams', ({ params, reply, req, ctx, cap, q }) => {
    const p = projectOf(params['projectId']);
    if (!p) return fail(reply, 404, `TF200016: The following project does not exist: ${params['projectId']}.`, 'ProjectDoesNotExistWithNameException');
    // `$mine=true`: only the teams the caller belongs to.
    const me = st(req).login;
    const teams = q['$mine'] === 'true' ? p.teams.filter((t) => me !== undefined && t.members.includes(me)) : p.teams;
    return list(topSkip(req, teams, cap).map((t) => teamJson(ctx, p, t)));
  }, { orgOnly: true });
  const teamOf = (params: Record<string, string>): { p: WorldProject; t: WorldProject['teams'][number] } | undefined => {
    const p = projectOf(params['projectId']);
    const t = p?.teams.find((x) => x.id === params['teamId'] || x.name.toLowerCase() === (params['teamId'] ?? '').toLowerCase());
    return p && t ? { p, t } : undefined;
  };
  route('/projects/:projectId/teams/:teamId', ({ params, reply, ctx }) => {
    const f = teamOf(params);
    return f ? teamJson(ctx, f.p, f.t) : notFound(reply, `The team "${params['teamId']}"`);
  }, { orgOnly: true });
  route('/projects/:projectId/teams/:teamId/members', ({ params, reply, req, ctx, cap }) => {
    const f = teamOf(params);
    return f ? list(topSkip(req, f.t.members, cap).map((m) => teamMemberJson(ctx, m))) : notFound(reply, `The team "${params['teamId']}"`);
  }, { orgOnly: true });

  // --- repositories, items
  const repoIn = (project: WorldProject | undefined, key: string | undefined): WorldRepo | undefined => (key === undefined ? undefined : cur.world.repo(key, project));
  route('/git/repositories', ({ project, ctx }) => {
    const repos = (project ? [project] : cur.world.projects).flatMap((p) => p.repos);
    return list(repos.map((r) => repoJson(ctx, r)));
  });
  route('/git/repositories/:repo', ({ project, params, reply, ctx }) => {
    const r = repoIn(project, params['repo']);
    return r ? repoJson(ctx, r) : noRepo(reply, params['repo'] ?? '');
  });
  route('/git/repositories/:repo/items', ({ project, params, reply, ctx, q, req }) => {
    const r = repoIn(project, params['repo']);
    if (!r) return noRepo(reply, params['repo'] ?? '');
    const path = q['path'] ?? q['scopePath'] ?? '/';
    const rel = path.replace(/^\//, '');
    // A request for a PR's source (its branch or one of its commits) reads that PR's own files first; any other version reads the repo's.
    const version = q['versionDescriptor.version'];
    const atSource = version === undefined ? undefined : r.prs.find((p) => p.sourceRefName === `refs/heads/${version.replace(/^refs\/heads\//, '')}` || p.iterations.some((i) => i.sourceCommit === version));
    const text = atSource?.headFiles.get(rel) ?? r.files.get(rel);
    if (text === undefined) return fail(reply, 404, `TF401174: The item ${path} could not be found in the repository ${r.name}.`, 'GitItemNotFoundException');
    if (q['download'] === 'true' || q['$format'] === 'octetStream') return reply.type('application/octet-stream').send(Buffer.from(text, 'utf8'));
    if (q['$format'] === 'text' || String(req.headers.accept ?? '').includes('text/plain')) return reply.type('text/plain; charset=utf-8').send(text);
    const commitId = r.prs[0]?.iterations[0]?.targetCommit ?? '0'.repeat(40);
    return {
      objectId: Buffer.from(path).toString('hex').padEnd(40, '0').slice(0, 40), gitObjectType: 'blob', commitId, path: `/${path.replace(/^\//, '')}`,
      isFolder: false, ...(q['includeContent'] === 'true' ? { content: text } : {}),
      url: `${ctx.base}/${cur.world.org}/${r.project.id}/_apis/git/repositories/${r.id}/items?path=${encodeURIComponent(path)}`,
    };
  });

  // --- pull requests
  /** `searchCriteria.minTime` and `maxTime` on the creation date, or on the closing date with `queryTimeRangeType=closed`. */
  const inRange = (pr: WorldPr, q: Q): boolean => {
    const min = q['searchCriteria.minTime'];
    const max = q['searchCriteria.maxTime'];
    if (min === undefined && max === undefined) return true;
    const closed = q['searchCriteria.queryTimeRangeType'] === 'closed';
    const at = Date.parse(closed ? (pr.closedDate ?? '') : pr.creationDate);
    if (Number.isNaN(at)) return false;
    return (min === undefined || at >= Date.parse(min)) && (max === undefined || at <= Date.parse(max));
  };
  const prList = (call: Call, repo?: WorldRepo): unknown => {
    const { project, q, ctx, reply, req, cap } = call;
    const status = q['searchCriteria.status'] ?? 'active';
    if (!PR_STATUSES.includes(status)) return fail(reply, 400, `The value "${status}" is not valid for searchCriteria.status.`, 'ArgumentException');
    const scope = repo ? repo.prs.map((pr) => ({ pr, repo })) : cur.world.allPrs(project);
    const rows = scope
      .filter(({ pr }) => status === 'all' || pr.status === status)
      .filter(({ pr }) => q['searchCriteria.creatorId'] === undefined || cur.world.identities.get(pr.createdBy)?.id === q['searchCriteria.creatorId'])
      .filter(({ pr }) => q['searchCriteria.reviewerId'] === undefined || pr.reviewers.some((r) => r.id === q['searchCriteria.reviewerId']))
      .filter(({ pr }) => q['searchCriteria.sourceRefName'] === undefined || pr.sourceRefName === q['searchCriteria.sourceRefName'])
      .filter(({ pr }) => q['searchCriteria.targetRefName'] === undefined || pr.targetRefName === q['searchCriteria.targetRefName'])
      .filter(({ repo: r }) => q['searchCriteria.repositoryId'] === undefined || r.id === q['searchCriteria.repositoryId'])
      .filter(({ pr }) => inRange(pr, q))
      .sort((a, b) => (a.pr.creationDate < b.pr.creationDate ? 1 : a.pr.creationDate > b.pr.creationDate ? -1 : b.pr.id - a.pr.id));
    return list(topSkip(req, rows, cap).map(({ pr, repo: r }) => prJson(ctx, r, pr)));
  };
  route('/git/pullRequests', (c) => prList(c));
  route('/git/repositories/:repo/pullRequests', (c) => {
    const r = repoIn(c.project, c.params['repo']);
    return r ? prList(c, r) : noRepo(c.reply, c.params['repo'] ?? '');
  });

  /** Finds a PR by id, within a repo when the URL names one. Sends the 404 itself when it cannot. */
  const prOf = (c: Call): { repo: WorldRepo; pr: WorldPr } | undefined => {
    const id = Number(c.params['prId']);
    if (c.params['repo'] !== undefined) {
      const r = repoIn(c.project, c.params['repo']);
      if (!r) return void noRepo(c.reply, c.params['repo']);
      const pr = r.prs.find((x) => x.id === id);
      return pr ? { repo: r, pr } : void noPr(c.reply);
    }
    const found = cur.world.allPrs(c.project).find((x) => x.pr.id === id);
    return found ? { repo: found.repo, pr: found.pr } : void noPr(c.reply);
  };
  const pr = (suffix: string, handler: (c: Call, f: { repo: WorldRepo; pr: WorldPr }) => unknown): void => {
    route(`/git/repositories/:repo/pullRequests/:prId${suffix}`, (c) => { const f = prOf(c); return f ? handler(c, f) : undefined; });
    if (suffix === '') route('/git/pullRequests/:prId', (c) => { const f = prOf(c); return f ? handler(c, f) : undefined; });
  };

  // --- writes: each changes the world, so the next read sees it
  const wh = writeHandlers({
    world: () => cur.world,
    git: () => cur.git,
    now: () => new Date(clock.now()).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    login: (req) => st(req).login ?? '',
    fail,
  });
  const PR_BASE = '/git/repositories/:repo/pullRequests/:prId';
  const write = (method: 'post' | 'put' | 'patch' | 'delete', suffix: string, handler: (c: WriteCall) => unknown): void => {
    const run = (c: Call): unknown => {
      const f = prOf(c);
      return f ? handler({ req: c.req, reply: c.reply, ctx: c.ctx, repo: f.repo, pr: f.pr, params: c.params }) : undefined;
    };
    route(`${PR_BASE}${suffix}`, run, {}, method);
    if (suffix === '') route('/git/pullRequests/:prId', run, {}, method);
  };
  write('post', '/threads', wh.createThread);
  write('patch', '/threads/:threadId', wh.updateThread);
  write('post', '/threads/:threadId/comments', wh.createComment);
  write('patch', '/threads/:threadId/comments/:commentId', wh.updateComment);
  write('post', '/reviewers', wh.addReviewers);
  write('put', '/reviewers/:reviewerId', wh.putReviewer);
  write('delete', '/reviewers/:reviewerId', wh.deleteReviewer);
  write('patch', '', wh.updatePr);

  pr('', (c, f) => prJson(c.ctx, f.repo, f.pr));
  pr('/reviewers', (c, f) => list(f.pr.reviewers.map((r) => reviewerJson(c.ctx, f.repo.project, f.pr, r, f.repo))));
  route('/git/repositories/:repo/pullRequests/:prId/reviewers/:reviewerId', (c) => {
    const f = prOf(c);
    if (!f) return undefined;
    const r = f.pr.reviewers.find((x) => x.id === c.params['reviewerId']);
    return r ? reviewerJson(c.ctx, f.repo.project, f.pr, r, f.repo) : notFound(c.reply, `The reviewer "${c.params['reviewerId']}"`);
  });
  pr('/statuses', (c, f) => list(f.pr.statuses.map((x, i) => ({
    id: i + 1, state: x.state, description: x.name, context: { name: x.name, genre: x.genre }, creationDate: x.createdDate, updatedDate: x.createdDate,
    createdBy: identityJson(c.ctx, f.pr.createdBy), targetUrl: `https://mock.invalid/status/${i + 1}`,
  }))));
  pr('/workitems', (c, f) => list(f.pr.workItems.map((id) => ({ id: String(id), url: `${c.ctx.base}/${cur.world.org}/_apis/wit/workItems/${id}` }))));

  route('/git/repositories/:repo/pullRequests/:prId/commits', (c) => {
    const f = prOf(c);
    if (!f) return undefined;
    const rows = f.pr.commitMessages.map((message, i) => ({ message, i }));
    return list(continuation(c.req, c.reply, rows, c.cap).map((x) => commitJson(c.ctx, f.repo, f.pr, x.message, x.i)));
  });

  pr('/iterations', (c, f) => list(f.pr.iterations.map((it) => iterationJson(c.ctx, f.repo, f.pr, it))));
  const iterationOf = (c: Call, f: { pr: WorldPr }) => f.pr.iterations.find((x) => x.id === Number(c.params['iterId']));
  route('/git/repositories/:repo/pullRequests/:prId/iterations/:iterId', (c) => {
    const f = prOf(c);
    if (!f) return undefined;
    const it = iterationOf(c, f);
    return it ? iterationJson(c.ctx, f.repo, f.pr, it) : notFound(c.reply, `The iteration ${c.params['iterId']}`);
  });
  route('/git/repositories/:repo/pullRequests/:prId/iterations/:iterId/changes', (c) => {
    const f = prOf(c);
    if (!f) return undefined;
    const it = iterationOf(c, f);
    if (!it) return notFound(c.reply, `The iteration ${c.params['iterId']}`);
    const { top, skip } = topSkipWindow(c.req, c.cap);
    // `$compareTo=k` (k between 1 and this iteration): what iterations k+1 to this one changed, each path once. Without it, this iteration's own list.
    const compareTo = Number((c.req.query as Record<string, string | undefined>)['$compareTo'] ?? 0);
    const changes = compareTo > 0 && compareTo < it.id
      ? [...new Map(f.pr.iterations.filter((x) => x.id > compareTo && x.id <= it.id).flatMap((x) => x.changes).map((ch) => [ch.path, ch])).values()]
      : it.changes;
    const more = skip + top < changes.length;
    return { changeEntries: changes.slice(skip, skip + top).map(changeJson), nextSkip: more ? skip + top : 0, nextTop: more ? top : 0 };
  });

  pr('/threads', (c, f) => list(f.pr.threads.map((t) => threadJson(c.ctx, f.repo, f.pr, t))));
  const threadOf = (c: Call, f: { pr: WorldPr }) => f.pr.threads.find((x) => x.id === Number(c.params['threadId']));
  route('/git/repositories/:repo/pullRequests/:prId/threads/:threadId', (c) => {
    const f = prOf(c);
    if (!f) return undefined;
    const t = threadOf(c, f);
    return t ? threadJson(c.ctx, f.repo, f.pr, t) : notFound(c.reply, `The thread ${c.params['threadId']}`);
  });
  route('/git/repositories/:repo/pullRequests/:prId/threads/:threadId/comments', (c) => {
    const f = prOf(c);
    if (!f) return undefined;
    const t = threadOf(c, f);
    return t ? list(t.comments.map((x) => commentJson(c.ctx, f.repo, f.pr, t, x))) : notFound(c.reply, `The thread ${c.params['threadId']}`);
  });
  route('/git/repositories/:repo/pullRequests/:prId/threads/:threadId/comments/:commentId', (c) => {
    const f = prOf(c);
    if (!f) return undefined;
    const t = threadOf(c, f);
    const cm = t?.comments.find((x) => x.id === Number(c.params['commentId']));
    return t && cm ? commentJson(c.ctx, f.repo, f.pr, t, cm) : notFound(c.reply, `The comment ${c.params['commentId']}`);
  });

  // --- policies
  const projectsOf = (p: WorldProject | undefined): WorldProject[] => (p ? [p] : cur.world.projects);
  route('/policy/configurations', ({ project, q, req, reply, ctx, cap }) => {
    const rows = projectsOf(project).flatMap((p) => p.policies.map((pol) => ({ p, pol }))).filter(({ p, pol }) => {
      const repoId = pol.repo === null ? null : p.repos.find((r) => r.name === pol.repo)?.id;
      const repoOk = q['repositoryId'] === undefined || repoId === null || repoId === q['repositoryId'];
      const refOk = q['refName'] === undefined || pol.refName === q['refName'];
      const typeOk = q['policyType'] === undefined || q['policyType'] === POLICY_TYPES[pol.type].id;
      return repoOk && refOk && typeOk;
    }).sort((a, b) => a.pol.id - b.pol.id);
    return list(continuation(req, reply, rows, cap).map(({ p, pol }) => policyConfigJson(ctx, p, pol)));
  });
  route('/policy/configurations/:id', ({ project, params, reply, ctx }) => {
    for (const p of projectsOf(project)) {
      const pol = p.policies.find((x) => x.id === Number(params['id']));
      if (pol) return policyConfigJson(ctx, p, pol);
    }
    return notFound(reply, `The policy configuration ${params['id']}`);
  });
  route('/policy/evaluations', ({ project, q, reply, ctx }) => {
    const wanted = q['artifactId'];
    if (wanted === undefined || wanted === '') return fail(reply, 400, 'The artifactId query parameter is required.', 'ArgumentException');
    for (const { pr: x, repo } of cur.world.allPrs(project)) {
      if (artifactId(repo.project, x) !== wanted) continue;
      return list(applicablePolicies(repo.project, repo, x).map((pol) => evaluationJson(ctx, repo, x, pol)));
    }
    return noPr(reply);
  }, { preview: true });

  // --- work items: a batch read by id
  route('/wit/workitems', ({ q, reply, ctx, project }) => {
    const ids = (q['ids'] ?? '').split(',').filter((x) => x !== '').map(Number);
    if (ids.length === 0 || ids.some((n) => !Number.isInteger(n))) return fail(reply, 400, 'The ids query parameter must list work item ids.', 'ArgumentException');
    if (ids.length > 200) return fail(reply, 400, 'VS403474: At most 200 work items can be read in one request.', 'ArgumentException');
    const fields = q['fields']?.split(',');
    const known = new Map(projectsOf(project).flatMap((p) => p.workItems).map((w) => [w.id, w]));
    const missing = ids.filter((id) => !known.has(id));
    if (missing.length > 0 && q['errorPolicy'] !== 'omit') return fail(reply, 404, `TF401232: Work item ${missing[0]} does not exist, or you do not have permissions to read it.`, 'WorkItemDoesNotExistException');
    return list(ids.map((id) => (known.has(id) ? workItemJson(ctx, known.get(id) as never, fields) : null)));
  });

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
