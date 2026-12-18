import type { FastifyReply, FastifyRequest } from 'fastify';
import type { GitStore } from '@prdash/mock-shared';
import type { MockClock } from '../clock.js';
import type { Ctx } from '../shapes.js';
import type { World, WorldProject, WorldRepo } from '../world.js';

export interface ReqState { login?: string; fault?: string; pageCap?: number }
export type Q = Record<string, string | undefined>;
export interface Call { req: FastifyRequest; reply: FastifyReply; project: WorldProject | undefined; params: Record<string, string>; q: Q; ctx: Ctx; cap: number | undefined }
export interface RouteOptions { preview?: boolean; noVersion?: boolean; orgOnly?: boolean }

/** What a group of routes reads: the current world (it follows a scenario switch), the request's state, how a route is declared, and the service's error answers. */
export interface RouteDeps {
  /** Registers a route at `/{org}/_apis...` and `/{org}/{project}/_apis...`, after the org, project and api-version checks. */
  route: (path: string, handler: (c: Call) => unknown, o?: RouteOptions, method?: 'get' | 'post' | 'put' | 'patch' | 'delete') => void;
  list: <T>(value: readonly T[]) => { count: number; value: readonly T[] };
  cur: { readonly world: World; readonly git: GitStore | undefined };
  st: (req: FastifyRequest) => ReqState;
  ctxOf: (req: FastifyRequest) => Ctx;
  fail: (reply: FastifyReply, status: number, message: string, typeKey?: string) => FastifyReply;
  notFound: (reply: FastifyReply, what: string) => FastifyReply;
  noPr: (reply: FastifyReply) => FastifyReply;
  noRepo: (reply: FastifyReply, key: string) => FastifyReply;
  repoIn: (project: WorldProject | undefined, key: string | undefined) => WorldRepo | undefined;
  projectsOf: (p: WorldProject | undefined) => WorldProject[];
  unauthorized: (reply: FastifyReply, detail?: string) => FastifyReply;
  unimplemented: (req: FastifyRequest, reply: FastifyReply) => FastifyReply;
  clock: MockClock;
  flavor: 'services' | 'server';
  /** The clock as the service writes a time: ISO, without milliseconds. */
  now: () => string;
}

/** One API area's routes of the mocked service (`routes/index.ts`, generated). */
export type RouteGroup = (deps: RouteDeps) => void;
