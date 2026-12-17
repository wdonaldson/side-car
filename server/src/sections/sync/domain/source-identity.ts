import type { IdentityDto, SourceGroupRow, SourceIdentityRow, TeamDto } from '@prdash/contracts';

/** What a credential says about itself, as the `source_identity` row. Scopes are names only, never a credential. */
export const identityRow = (sourceId: string, d: IdentityDto, observedAt: number): SourceIdentityRow => ({
  sourceId, login: d.login, platformUserId: d.platformUserId, email: d.email ?? null, emailVerified: d.emailVerified ?? null,
  displayName: d.displayName ?? null, kind: d.kind, groupsReadable: d.groupsReadable ?? null, scopesSeen: [], observedAt,
});

/** A team or group the credential can see, as a `source_group` row. `members` is null when the credential cannot read them. */
export const groupRow = (sourceId: string, t: TeamDto, observedAt: number): SourceGroupRow => ({
  sourceId, groupRef: t.platformId, name: t.name, kind: t.kind, parent: t.parent ?? null, members: t.memberLogins === undefined ? null : [...t.memberLogins], observedAt,
});
