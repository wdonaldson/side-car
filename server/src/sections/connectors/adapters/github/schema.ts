import { Type, type Static, type TSchema } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { ConnectorFailure } from '../../domain/errors.js';

/**
 * What the GitHub REST API sends that the connector reads, as schemas: a response is validated before any of it is mapped,
 * so a proxy's HTML page or a server version that changed a field fails here with the path of the field, never with a
 * value. Objects are open (GitHub adds fields); only what is read is named.
 */
const Str = Type.String({ minLength: 1 });

export const UserResponse = Type.Object({
  login: Str,
  node_id: Str,
  type: Type.String(),
  name: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  email: Type.Optional(Type.Union([Type.String(), Type.Null()])),
});
export const OrgResponse = Type.Object({ login: Str, node_id: Str });
export const OrgList = Type.Array(OrgResponse);
export const RepoResponse = Type.Object({ name: Str, node_id: Str, owner: Type.Object({ login: Str, node_id: Str }) });
export const RepoList = Type.Array(RepoResponse);
export const TeamResponse = Type.Object({
  slug: Str,
  node_id: Str,
  parent: Type.Optional(Type.Union([Type.Object({ node_id: Str }), Type.Null()])),
});
export const TeamList = Type.Array(TeamResponse);
export const MemberList = Type.Array(Type.Object({ login: Str }));
export const EmailList = Type.Array(Type.Object({ email: Str, primary: Type.Boolean(), verified: Type.Boolean() }));

/** Returns `value` as its schema's type, or throws `unsupported` naming the paths that do not fit (never the values). */
export function parseResponse<S extends TSchema>(schema: S, what: string, value: unknown): Static<S> {
  if (Value.Check(schema, value)) return value;
  const problems = [...Value.Errors(schema, value)].slice(0, 5).map((e) => `${e.path === '' ? '/' : e.path} ${e.message.toLowerCase()}`);
  throw new ConnectorFailure('unsupported', `GitHub answered ${what} in a form this app does not understand (${problems.join('; ')}). The server may be a version it does not support.`);
}
