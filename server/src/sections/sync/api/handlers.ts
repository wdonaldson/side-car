import type { ScopeNodeRow } from '@prdash/contracts';
import { routes, type ScopeNodeView, type SourceView } from '@prdash/shared';
import { ApiFailure, handler, type Handler } from '../../../api.js';
import type { Exclusions, NodeExclusion } from '../app/exclusions.js';
import { SourceError, type SourceDetails, type SourceErrorCode, type SourcesService } from '../app/sources.js';

export interface SourceHandlerDeps {
  sources: SourcesService;
  /** What each node's toggle shows and does. Without it every node reads as included and the toggle is refused (501). */
  exclusions?: Exclusions;
}

const STATUS: Record<SourceErrorCode, number> = {
  'unknown-platform': 400, 'unknown-edition': 400, 'bad-url': 400, 'already-added': 409, 'not-found': 404, 'no-connector': 501, 'no-credential': 409,
  'credential-rejected': 422, 'credential-unavailable': 422, 'no-access': 422, 'sso-required': 422, unreachable: 502, 'rate-limited': 429, unsupported: 422, 'nothing-found': 422, 'key-clash': 409,
};

const INCLUDED: NodeExclusion = { excluded: false, own: false };

const nodeView = (n: ScopeNodeRow, exclusion: NodeExclusion): ScopeNodeView => ({
  key: n.naturalKey, level: n.level, ...(n.parent === null ? {} : { parent: n.parent }), name: n.name, access: n.access, archived: n.archived, exclusion,
});

/** What the Sources panel shows of a source: its tree and who the credential is. Nothing here is a secret (the store holds none). */
export function sourceView({ source, nodes, identity }: SourceDetails, exclusions: ReadonlyMap<string, NodeExclusion> = new Map()): SourceView {
  return {
    id: source.id, platform: source.platform, edition: source.edition, baseUrl: source.baseUrl, displayName: source.displayName, addedAt: source.addedAt,
    ...(source.lastDiscoveredAt === null ? {} : { lastDiscoveredAt: source.lastDiscoveredAt }), access: source.access,
    ...(identity === undefined ? {} : {
      identity: {
        login: identity.login, kind: identity.kind, ...(identity.displayName === null ? {} : { displayName: identity.displayName }),
        ...(identity.groupsReadable === null ? {} : { groupsReadable: identity.groupsReadable }),
      },
    }),
    nodes: nodes.map((n) => nodeView(n, exclusions.get(n.naturalKey) ?? INCLUDED)),
  };
}

async function translate<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof SourceError) throw new ApiFailure(STATUS[error.code], error.code, error.message);
    throw error;
  }
}

/** The routes behind Settings → Sources: list, add, rediscover, remove. Each reply is checked against its schema before it is sent. */
export function sourceHandlers(deps: SourceHandlerDeps): Handler[] {
  const { sources, exclusions } = deps;
  const viewOf = async (details: SourceDetails): Promise<SourceView> => sourceView(details, exclusions === undefined ? undefined : await exclusions.describe(details.source, details.nodes));
  return [
    handler(routes.sources, async () => ({ sources: await Promise.all((await sources.list()).map(viewOf)) })),
    handler(routes.addSource, ({ body }) => translate(async () => viewOf(await sources.add(body)))),
    handler(routes.rediscoverSource, ({ body }) => translate(async () => viewOf(await sources.rediscover(body.id)))),
    handler(routes.testSource, ({ body }) => translate(() => sources.test(body.id))),
    handler(routes.removeSource, ({ body }) => translate(async () => {
      await sources.remove(body.id);
      return { removed: true as const };
    })),
    handler(routes.setExclusion, ({ body }) => translate(async () => {
      if (exclusions === undefined) throw new ApiFailure(501, 'no-exclusions', 'Exclusions are not available in this service.');
      await exclusions.set(body.id, body.key, body.excluded);
      const details = (await sources.list()).find((d) => d.source.id === body.id);
      if (details === undefined) throw new SourceError('not-found', 'That source is not connected.');
      return viewOf(details);
    })),
  ] as unknown as Handler[];
}
