import { Type, type Static, type TSchema } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { ConnectorFailure } from '../../domain/errors.js';

/**
 * What the Azure DevOps REST API sends that the connector reads, as schemas: a response is validated before any of it is
 * mapped, so a sign-in page, a proxy or a server version that changed a field fails here with the path of the field, never
 * with a value. Objects are open (the service adds fields); only what is read is named.
 */
const Str = Type.String({ minLength: 1 });
const list = <T extends TSchema>(item: T) => Type.Object({ value: Type.Array(item), count: Type.Optional(Type.Integer()) });

export const ProjectList = list(Type.Object({ id: Str, name: Str, state: Type.Optional(Type.String()) }));
export const RepoList = list(Type.Object({ id: Str, name: Str, isDisabled: Type.Optional(Type.Boolean()), project: Type.Optional(Type.Object({ id: Str })) }));
export const TeamList = list(Type.Object({ id: Str, name: Str }));
export const MemberList = list(
  Type.Object({
    identity: Type.Object({ id: Type.Optional(Type.String()), uniqueName: Str, displayName: Type.Optional(Type.String()), isContainer: Type.Optional(Type.Boolean()) }),
  }),
);
export const ConnectionData = Type.Object({
  authenticatedUser: Type.Object({
    id: Str,
    providerDisplayName: Type.Optional(Type.String()),
    customDisplayName: Type.Optional(Type.String()),
    properties: Type.Optional(
      Type.Object({
        Account: Type.Optional(Type.Object({ $value: Type.Optional(Type.String()) })),
        SchemaClassName: Type.Optional(Type.Object({ $value: Type.Optional(Type.String()) })),
      }),
    ),
  }),
});

/** Returns `value` as its schema's type, or throws `unsupported` naming the paths that do not fit (never the values). */
export function parseResponse<S extends TSchema>(schema: S, what: string, value: unknown): Static<S> {
  if (Value.Check(schema, value)) return value;
  const problems = [...Value.Errors(schema, value)].slice(0, 5).map((e) => `${e.path === '' ? '/' : e.path} ${e.message.toLowerCase()}`);
  throw new ConnectorFailure('unsupported', `Azure DevOps answered ${what} in a form this app does not understand (${problems.join('; ')}). The server may be a version it does not support.`);
}
