// The directory's types: the store port and the rows it holds live in @prdash/contracts (directory-store.ts) so the
// SQLite adapter in `storage` can implement them; this section re-exports them for its own code and tests.
export type {
  AccountKey, DirectoryStore, LinkKind, LinkRefusalRow, PersonAccountRow, PersonRow, PlatformAccountRow, RepoAccessRow, TeamRow,
} from '@prdash/contracts';
