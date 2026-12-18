import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Ctx } from '../shapes.js';
import type { World, WorldPr, WorldRepo } from '../world.js';

export interface Rate { limit: number; remaining: number; used: number; reset: number }
export interface ReqState { login?: string; token?: string; rate?: Rate; pageCap?: number; ghes: boolean; fault?: string }

export type RepoParams = { Params: { owner: string; repo: string } };
export type PrParams = { Params: { owner: string; repo: string; number: string } };

/** What a group of routes reads: the current world (it follows a scenario switch), the request's state and the mock's answers for an error. */
export interface RouteDeps {
  cur: { readonly world: World };
  st: (req: FastifyRequest) => ReqState;
  ctxOf: (req: FastifyRequest) => Ctx;
  fail: (reply: FastifyReply, status: number, message: string, extra?: Record<string, unknown>) => FastifyReply;
  notFound: (reply: FastifyReply) => FastifyReply;
  unimplemented: (req: FastifyRequest, reply: FastifyReply) => FastifyReply;
  rateOf: (token: string, exhausted: boolean) => Rate;
  repoOf: (p: { owner: string; repo: string }) => WorldRepo | undefined;
  prOf: (p: { owner: string; repo: string; number: string }) => { repo: WorldRepo; pr: WorldPr } | undefined;
}

/** One area's GET routes of the mocked REST API, registered at the root and under the Enterprise Server prefix (`routes/index.ts`, generated). */
export type RouteGroup = (api: FastifyInstance, deps: RouteDeps) => void;
