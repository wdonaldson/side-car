/**
 * Mounts typed routes (ADR-0012). A section describes a route as a `Handler` over a schema from `@prdash/shared`;
 * the composition root (app.ts) mounts it. Every request body is checked against the route's schema before the
 * handler runs, and every reply against its response schema before it is sent.
 */
import type { FastifyInstance } from 'fastify';
import { Value } from '@sinclair/typebox/value';
import type { BodyOf, ErrorResponse, QueryOf, ResponseOf, RouteDef } from '@prdash/shared';

/** A handler's way to answer with an error: the status, a stable code for the client, and optional detail. */
export class ApiFailure extends Error {
  constructor(readonly status: number, readonly code: string, readonly detail?: string) {
    super(detail ?? code);
    this.name = 'ApiFailure';
  }
}

export interface HandlerRequest<R extends RouteDef> {
  readonly body: BodyOf<R>;
  /** The checked query string of a route that declares one, else undefined. */
  readonly query: QueryOf<R>;
  /** The launch session the request belongs to (see the launch guard). */
  readonly session: string;
}

export interface Handler<R extends RouteDef = RouteDef> {
  readonly route: R;
  handle(req: HandlerRequest<R>): Promise<ResponseOf<R>> | ResponseOf<R>;
}

export const handler = <R extends RouteDef>(route: R, handle: Handler<R>['handle']): Handler<R> => ({ route, handle });

export function mountRoutes(app: FastifyInstance, handlers: readonly Handler[]): void {
  for (const h of handlers) {
    app.route({
      method: h.route.method,
      url: h.route.path,
      handler: async (req, reply) => {
        const fail = (status: number, body: ErrorResponse) => reply.code(status).send(body);
        let body: unknown;
        if (h.route.body !== undefined) {
          body = req.body;
          if (!Value.Check(h.route.body, body)) {
            const first = [...Value.Errors(h.route.body, body)][0];
            return fail(400, { error: 'bad-request', detail: first === undefined ? 'invalid body' : `${first.path || '/'}: ${first.message}` });
          }
        }
        let query: unknown;
        if (h.route.query !== undefined) {
          query = req.query;
          if (!Value.Check(h.route.query, query)) {
            const first = [...Value.Errors(h.route.query, query)][0];
            return fail(400, { error: 'bad-request', detail: first === undefined ? 'invalid query' : `${first.path || '/'}: ${first.message}` });
          }
        }
        try {
          const out: unknown = await h.handle({ body: body as never, query: query as never, session: req.launchSession });
          if (!Value.Check(h.route.response, out)) return fail(500, { error: 'bad-response', detail: `${h.route.method} ${h.route.path} produced a reply that does not match its schema` });
          return reply.send(out);
        } catch (error) {
          if (error instanceof ApiFailure) return fail(error.status, { error: error.code, ...(error.detail === undefined ? {} : { detail: error.detail }) });
          throw error;
        }
      },
    });
  }
}
