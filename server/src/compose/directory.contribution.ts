import { createLinkingService, createPersonOf } from '../sections/directory/index.js';
import { createIdentityReader } from '../sections/sync/index.js';
import { createSqliteDirectoryStore, createSqliteSourceIdentityStore } from '../sections/storage/index.js';
import type { ServiceContribution, ServiceContext } from './context.js';

/** The directory's store, shared with whatever reads people (the fact providers, the queue). */
export const directoryStoreOf = (ctx: ServiceContext) => ctx.once('directoryStore', () => createSqliteDirectoryStore(ctx.db));

/** A linked account is the directory's person: what the user confirmed in Settings, read when a PR is. */
export const personOfLinks = (ctx: ServiceContext) => ctx.once('personOf', () => createPersonOf({ store: directoryStoreOf(ctx), ownerId: ctx.principal.id }));

export const directory: ServiceContribution = (ctx) => {
  const { principal, sources, ulid, now, db } = ctx;
  const directoryStore = directoryStoreOf(ctx);
  return {
    directory: {
      service: createLinkingService({ store: directoryStore, ownerId: principal.id, ulid, now }),
      sources: async () => {
        const identities = await createIdentityReader({ stores: { sources, identities: createSqliteSourceIdentityStore({ db }) } }).read(principal.id);
        const groups = new Map(identities.map((i) => [i.source.id, i.identity.groupsReadable]));
        return (await sources.list(principal.id)).map((s) => ({ id: s.id, name: s.displayName, platform: s.platform, groupsReadable: groups.get(s.id) ?? null }));
      },
    },
  };
};
