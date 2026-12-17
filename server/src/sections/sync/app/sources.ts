import type { ConnectorErrorCode, IdentityDto, ScopeNodeDto, ScopeNodeRow, SourceConnector, SourceIdentityRow, SourceIdentityStore, SourceRef, SourceRow, SourceStore, TokenSource, UnitOfWork } from '@prdash/contracts';
import type { Logger } from '@prdash/core';
import { REPOSITORIES, type Sync } from '../../storage/index.js';
import type { SourcePlatform } from '../domain/platforms.js';
import { findKeyClash, sourceAccessOf, toNodeRows } from '../domain/scope-nodes.js';

/** Why a source operation was refused, as a code the UI can act on and a message fit to show. Never carries a token. */
export type SourceErrorCode =
  | 'unknown-platform' | 'unknown-edition' | 'bad-url' | 'already-added' | 'not-found' | 'no-connector' | 'no-credential'
  | 'credential-rejected' | 'no-access' | 'sso-required' | 'unreachable' | 'rate-limited' | 'unsupported' | 'nothing-found' | 'key-clash';

export class SourceError extends Error {
  constructor(readonly code: SourceErrorCode, message: string, readonly retryAt?: number) {
    super(message);
    this.name = 'SourceError';
  }
}

/** The credential a source reads with. The binding of a credential to a source belongs to `credentials` (F12); this is the one question sync asks it. */
export interface SourceCredentials {
  /** The token source for a source, or undefined when no credential is set up for it. `credentialRef` is what the user picked in the add flow; it is a reference, never a token. */
  tokenSource(src: SourceRef, credentialRef?: string): TokenSource | undefined;
}

export interface SourcesDeps {
  /** Reads. Writes go through the unit of work so a source, its nodes and its identity land together or not at all. */
  stores: { sources: SourceStore; identities: SourceIdentityStore };
  unitOfWork: UnitOfWork;
  connectors: { list(): readonly SourceConnector[] };
  platforms: readonly SourcePlatform[];
  credentials: SourceCredentials;
  /** The person who owns the sources: the one local user in phase 1. */
  ownerId: string;
  now: () => number;
  log?: Logger;
}

export interface SourceDetails {
  source: SourceRow;
  nodes: ScopeNodeRow[];
  identity: SourceIdentityRow | undefined;
}

export interface AddSourceInput {
  platform: string;
  edition: string;
  url: string;
  credentialRef?: string;
}

export interface SourcesService {
  /** Validates with one identity read and one discovery, then stores the source, its tree and the credential's identity. Nothing is stored when either fails. */
  add(input: AddSourceInput): Promise<SourceDetails>;
  list(): Promise<SourceDetails[]>;
  get(id: string): Promise<SourceDetails | undefined>;
  /** Reads the tree again: new nodes appear, renamed ones keep their identity, vanished ones go. A failure keeps what was stored and records why. */
  rediscover(id: string): Promise<SourceDetails>;
  /** Removes the source and everything cached under it. */
  remove(id: string): Promise<void>;
}

const silent: Logger = {
  trace: () => undefined, debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined, fatal: () => undefined,
  child: () => silent,
};

const KNOWN_CODES: readonly ConnectorErrorCode[] = ['rate-limited', 'no-access', 'sso-required', 'unauthorized', 'not-found', 'unreachable', 'unsupported'];

/** What a connector's failure means here. Anything that is not a connector failure is a bug and is not translated. */
function failureOf(error: unknown): SourceError | undefined {
  if (!(error instanceof Error)) return undefined;
  const { code, retryAt } = error as { code?: unknown; retryAt?: unknown };
  if (typeof code !== 'string' || !KNOWN_CODES.includes(code as ConnectorErrorCode)) return undefined;
  const map: Record<ConnectorErrorCode, SourceErrorCode> = {
    unauthorized: 'credential-rejected', 'no-access': 'no-access', 'sso-required': 'sso-required', unreachable: 'unreachable',
    'rate-limited': 'rate-limited', 'not-found': 'not-found', unsupported: 'unsupported',
  };
  return new SourceError(map[code as ConnectorErrorCode], error.message, typeof retryAt === 'number' ? retryAt : undefined);
}

/** What a failure says about the source, when it says anything: a rate limit or a missing endpoint says nothing about access. */
function accessAfter(code: SourceErrorCode): SourceRow['access'] | undefined {
  if (code === 'credential-rejected' || code === 'no-access') return 'no-access';
  if (code === 'sso-required') return 'sso-required';
  if (code === 'unreachable') return 'unreachable';
  return undefined;
}

const identityRow = (sourceId: string, d: IdentityDto, observedAt: number): SourceIdentityRow => ({
  sourceId, login: d.login, platformUserId: d.platformUserId, email: d.email ?? null, emailVerified: d.emailVerified ?? null,
  displayName: d.displayName ?? null, kind: d.kind, groupsReadable: d.groupsReadable ?? null, scopesSeen: [], observedAt,
});

async function collect(nodes: AsyncIterable<ScopeNodeDto>): Promise<ScopeNodeDto[]> {
  const out: ScopeNodeDto[] = [];
  for await (const n of nodes) out.push(n);
  return out;
}

export function createSourcesService(deps: SourcesDeps): SourcesService {
  const { stores, unitOfWork, now, ownerId } = deps;
  const log = deps.log ?? silent;
  const adding = new Set<string>();
  const rediscovering = new Map<string, Promise<SourceDetails>>();

  const platformOf = (id: string): SourcePlatform => {
    const p = deps.platforms.find((x) => x.platform === id);
    if (p === undefined) throw new SourceError('unknown-platform', `Sources on "${id}" are not supported. Choose GitHub or Azure DevOps.`);
    return p;
  };

  const refOf = (row: SourceRow): SourceRef => ({ sourceId: row.id, baseUrl: row.baseUrl, edition: row.edition });

  /** Reads the identity and the tree through the platform's connector. Every failure is a `SourceError`. */
  async function read(platform: string, src: SourceRef, credentialRef: string | undefined): Promise<{ identity: IdentityDto; nodes: ScopeNodeDto[] }> {
    const connector = deps.connectors.list().find((c) => c.platform === platform);
    if (connector === undefined) throw new SourceError('no-connector', `No connector for ${platform} is installed.`);
    const tokens = deps.credentials.tokenSource(src, credentialRef);
    if (tokens === undefined) throw new SourceError('no-credential', 'No credential is set up for this source. Add one in Settings, then try again.');
    try {
      const { reads } = connector.create(src, tokens);
      const identity = await reads.getIdentity();
      const nodes = await collect(reads.discover(src));
      return { identity, nodes };
    } catch (error) {
      const failure = failureOf(error);
      if (failure === undefined) throw error;
      log.info('sources.read.failed', { sourceId: src.sourceId, code: failure.code });
      throw failure;
    }
  }

  async function details(row: SourceRow): Promise<SourceDetails> {
    const [nodes, identity] = await Promise.all([stores.sources.nodes(row.id), stores.identities.get(row.id)]);
    return { source: row, nodes: nodes.sort((a, b) => a.naturalKey.localeCompare(b.naturalKey)), identity };
  }

  async function owned(id: string): Promise<SourceRow> {
    const row = await stores.sources.get(id);
    if (row === undefined || row.ownerId !== ownerId) throw new SourceError('not-found', 'That source is not connected.');
    return row;
  }

  async function rediscoverNow(id: string): Promise<SourceDetails> {
    const row = await owned(id);
    const platform = platformOf(row.platform);
    const before = await stores.sources.nodes(id);
    let found: Awaited<ReturnType<typeof read>>;
    try {
      found = await read(row.platform, refOf(row), undefined);
      if (found.nodes.length === 0 && before.length > 0) throw new SourceError('no-access', 'This credential can no longer read anything under this source. What was found before is kept: check the token, then rediscover.');
    } catch (error) {
      if (error instanceof SourceError) {
        const access = accessAfter(error.code);
        if (access !== undefined && access !== row.access) await stores.sources.put({ ...row, access });
      }
      throw error;
    }
    // Strictly after every earlier sighting, so "not seen this time" is exact even if two reads land in one millisecond.
    const at = Math.max(now(), ...before.map((n) => n.seenAt + 1));
    const rows = toNodeRows(id, found.nodes, at, platform.topLevel);
    const clash = findKeyClash(before, rows);
    if (clash !== undefined) {
      log.info('sources.rediscover.key-clash', { sourceId: id, key: clash.moving.naturalKey });
      throw new SourceError('key-clash', `"${clash.was.name}" is now called "${clash.moving.name}" on the platform, a name this app still holds for a different item (${clash.moving.naturalKey}, last seen as "${clash.holder.name}"), so it cannot tell them apart yet. Nothing was changed. Try again once the names have settled, or remove and add this source again.`);
    }
    const next: SourceRow = { ...row, lastDiscoveredAt: now(), access: sourceAccessOf(rows.filter((n) => n.parent === null)) };
    const gone = await unitOfWork.run((tx) => {
      const sources = tx.repo<Sync<SourceStore>>(REPOSITORIES.sources);
      sources.put(next);
      sources.putNodes(rows);
      const removed = sources.forgetNodes(id, at);
      tx.repo<Sync<SourceIdentityStore>>(REPOSITORIES.sourceIdentities).put(identityRow(id, found.identity, now()));
      return removed;
    });
    log.info('sources.rediscovered', { sourceId: id, nodes: rows.length, gone });
    return details(next);
  }

  return {
    async add(input) {
      const platform = platformOf(input.platform);
      if (!platform.editions.includes(input.edition)) throw new SourceError('unknown-edition', `"${input.edition}" is not a ${input.platform} edition. Choose one of: ${platform.editions.join(', ')}.`);
      let baseUrl: string;
      try {
        baseUrl = platform.normaliseUrl(input.edition, input.url);
      } catch (error) {
        throw new SourceError('bad-url', error instanceof Error ? error.message : 'That address cannot be used.');
      }
      const id = platform.sourceId(input.edition, baseUrl);
      if (adding.has(id)) throw new SourceError('already-added', 'That source is already being added.');
      adding.add(id); // before the first await, so a second add of the same host cannot slip past the check below
      try {
        if ((await stores.sources.get(id)) !== undefined) throw new SourceError('already-added', 'That source is already connected.');
        const src: SourceRef = { sourceId: id, baseUrl, edition: input.edition };
        const { identity, nodes } = await read(input.platform, src, input.credentialRef);
        if (nodes.length === 0) throw new SourceError('nothing-found', 'This credential can read no organisations or repositories. Check what the token is allowed to see, then try again.');
        const at = now();
        const rows = toNodeRows(id, nodes, at, platform.topLevel);
        const row: SourceRow = {
          id, ownerId, platform: platform.platform, baseUrl, edition: input.edition, displayName: platform.displayName(input.edition, baseUrl),
          addedAt: at, lastDiscoveredAt: at, access: sourceAccessOf(rows.filter((n) => n.parent === null)),
        };
        await unitOfWork.run((tx) => {
          tx.repo<Sync<SourceStore>>(REPOSITORIES.sources).put(row);
          tx.repo<Sync<SourceStore>>(REPOSITORIES.sources).putNodes(rows);
          tx.repo<Sync<SourceIdentityStore>>(REPOSITORIES.sourceIdentities).put(identityRow(id, identity, at));
        });
        log.info('sources.added', { sourceId: id, edition: input.edition, nodes: rows.length });
        return await details(row);
      } finally {
        adding.delete(id);
      }
    },

    async list() {
      const rows = await stores.sources.list(ownerId);
      return Promise.all(rows.map((r) => details(r)));
    },

    async get(id) {
      const row = await stores.sources.get(id);
      return row === undefined || row.ownerId !== ownerId ? undefined : details(row);
    },

    rediscover(id) {
      const running = rediscovering.get(id);
      if (running !== undefined) return running; // a second click joins the read in progress
      const run = rediscoverNow(id);
      rediscovering.set(id, run);
      const done = (): void => { rediscovering.delete(id); };
      run.then(done, done);
      return run;
    },

    async remove(id) {
      await owned(id);
      await stores.sources.remove(id);
      log.info('sources.removed', { sourceId: id });
    },
  };
}
