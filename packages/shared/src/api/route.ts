import type { TSchema } from '@sinclair/typebox';


export interface RouteDef<Body extends TSchema | undefined = TSchema | undefined, Res extends TSchema = TSchema, Query extends TSchema | undefined = TSchema | undefined> {
  readonly method: 'GET' | 'POST';
  readonly path: string;
  readonly body: Body;
  readonly response: Res;
  /** The query string, when the route has one: an object of optional text fields. */
  readonly query?: Query;
}

export const route = <Body extends TSchema | undefined, Res extends TSchema, Query extends TSchema | undefined = undefined>(
  method: 'GET' | 'POST', path: string, body: Body, response: Res, query?: Query,
): RouteDef<Body, Res, Query> => ({ method, path, body, response, ...(query === undefined ? {} : { query }) });

