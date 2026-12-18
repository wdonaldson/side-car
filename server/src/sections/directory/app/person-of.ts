import type { DirectoryStore } from '../domain/directory.js';

/**
 * The directory person a platform account is linked to, for a fact that names a person (F04 T022: the accountable human of an agent
 * PR). It answers with the person id only for a link the user confirmed or a verified email made; an account with no link, or on a
 * source the directory has not seen, has no answer, and the fact then stays the platform account.
 */
export interface PersonOfDeps {
  store: Pick<DirectoryStore, 'links'>;
  ownerId: string;
}

export function createPersonOf(deps: PersonOfDeps): (sourceId: string, account: { platformUserId: string }) => Promise<string | undefined> {
  return async (sourceId, account) => (await deps.store.links(deps.ownerId)).find((l) => l.sourceId === sourceId && l.platformUserId === account.platformUserId)?.personId;
}
