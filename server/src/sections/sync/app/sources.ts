import type { ConnectorErrorCode, CredentialResultName, IdentityDto, ScopeNodeDto, ScopeNodeRow, ScopeRef, SourceConnector, SourceIdentityRow, SourceIdentityStore, SourceRef, SourceRow, SourceStore, TokenSource, UnitOfWork } from '@prdash/contracts';
import type { Logger } from '@prdash/core';
import { isCredentialUnavailable, type CredentialsService } from '../../credentials/index.js';
import { REPOSITORIES, type Sync } from '../../storage/index.js';
import type { SourcePlatform } from '../domain/platforms.js';
import { findKeyClash, sourceAccessOf, toNodeRows } from '../domain/scope-nodes.js';
import { accessCheck, expiryCheck, gitFailed, gitOk, gitSkipped, identityFailed, identityInconclusive, identityOk, identityRateLimited, resultOf, scopesCheck, ssoOrgOf, type CredentialCheck, type TestResultName } from '../domain/credential-checks.js';
import { identityRow } from '../domain/source-identity.js';

/** Why a source operation was refused, as a code the UI can act on and a message fit to show. Never carries a token. */
export type SourceErrorCode =
  | 'unknown-platform' | 'unknown-edition' | 'bad-url' | 'already-added' | 'not-found' | 'no-connector' | 'no-credential'
  | 'credential-rejected' | 'credential-unavailable' | 'no-access' | 'sso-required' | 'unreachable' | 'rate-limited' | 'unsupported' | 'nothing-found' | 'key-clash';

export class SourceError extends Error {
  constructor(readonly code: SourceErrorCode, message: string, readonly retryAt?: number) {
    super(message);
    this.name = 'SourceError';
  }
}

/** The credential a source reads with. The binding of a credential to a source belongs to `credentials` (F12); this is the one question sync asks it. */
export interface SourceCredentials {
  /**
   * The token source for a source, or undefined when no credential is set up for it. `credentialRef` is what the user picked in the
   * add flow; it is a reference, never a token. It may answer later: looking up a reference reads the database.
   */
  tokenSource(src: SourceRef, credentialRef?: string): TokenSource | undefined | Promise<TokenSource | undefined>;
}

export interface SourcesDeps {
  /** Reads. Writes go through the unit of work so a source, its nodes and its identity land together or not at all. */
  stores: { sources: SourceStore; identities: SourceIdentityStore };
  unitOfWork: UnitOfWork;
  connectors: { list(): readonly SourceConnector[] };
  platforms: readonly SourcePlatform[];
  credentials: SourceCredentials;
  /** What Test needs of the credentials section: the credential set up for a scope, where to record what it found, and the git probe. Without it Test is refused (501). */
  credentialTesting?: Pick<CredentialsService, 'find' | 'recordStatus' | 'probeGit'>;
  /** The resolved `sync.excluded` of a scope (the settings cascade, as sync reads it). Test leaves an excluded place out of what it calls unreadable. Without it nothing is excluded. */
  excluded?: (scope: ScopeRef) => Promise<boolean>;
  /** The person who owns the sources: the one local user in phase 1. */
  ownerId: string;
  now: () => number;
  log?: Logger;
}

/** What Test found, as the panel shows it: named checks, each ok or failed with a phrase and what to do, and the one result they add up to. */
export interface CredentialTestResult {
  credentialId: string;
  result: TestResultName;
  checks: CredentialCheck[];
  testedAt: number;
  /** When the platform allows more requests, when it said (a `rate-limited` result). */
  retryAt?: number;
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
  /**
   * Tests the credential a source reads with (F12 plan D6): signs in, reads what it may do and when it expires, and, when the source
   * has a git credential, reads one repository with it. The outcome is recorded on the credential (names and fixed phrases only).
   * Throws `no-credential` when none is set up, `unsupported` when this service cannot record one.
   */
  test(id: string): Promise<CredentialTestResult>;
}

const silent: Logger = {
  trace: () => undefined, debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined, fatal: () => undefined,
  child: () => silent,
};

const KNOWN_CODES: readonly ConnectorErrorCode[] = ['rate-limited', 'no-access', 'sso-required', 'unauthorized', 'not-found', 'unreachable', 'unsupported'];

/** What a connector's failure means here. Anything that is not a connector failure is a bug and is not translated. */
function failureOf(error: unknown): SourceError | undefined {
  if (!(error instanceof Error)) return undefined;
  // The credential's own reason (the file is missing, the keychain refused, the login is signed out), in the words the credentials section wrote: the credential's name, never where or what it holds.
  if (isCredentialUnavailable(error)) return new SourceError('credential-unavailable', error.message);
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
    try {
      const tokens = await deps.credentials.tokenSource(src, credentialRef);
      if (tokens === undefined) throw new SourceError('no-credential', 'No credential is set up for this source. Add one in Settings, then try again.');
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

  function rediscover(id: string): Promise<SourceDetails> {
    const running = rediscovering.get(id);
    if (running !== undefined) return running; // a second click joins the read in progress
    const run = rediscoverNow(id);
    rediscovering.set(id, run);
    const done = (): void => { rediscovering.delete(id); };
    run.then(done, done);
    return run;
  }

  /** A failure of a read during Test, as the check that says it and the result it adds up to. Throws what is not a failure of the credential or the platform. */
  function failureCheck(error: unknown, checkId: 'identity' | 'access'): { failure: Exclude<TestResultName, 'ok' | 'git-failed'>; check: CredentialCheck; retryAt?: number } {
    if (isCredentialUnavailable(error)) return { failure: 'unavailable', check: { ...identityFailed('unavailable', error.message, error.hint), id: checkId } };
    const known = failureOf(error);
    if (known === undefined || known.code === 'no-credential' || known.code === 'no-connector') throw known ?? error;
    if (known.code === 'rate-limited') return { failure: 'rate-limited', check: { ...identityRateLimited(known.retryAt), id: checkId }, ...(known.retryAt === undefined ? {} : { retryAt: known.retryAt }) };
    if (known.code === 'not-found' || known.code === 'unsupported') return { failure: 'inconclusive', check: { ...identityInconclusive(), id: checkId } };
    const failure = known.code === 'credential-rejected' ? 'rejected' : known.code === 'sso-required' ? 'sso-required' : known.code === 'no-access' ? 'no-access' : 'unreachable';
    return { failure, check: { ...identityFailed(failure, undefined, undefined, failure === 'sso-required' ? ssoOrgOf(known.message) : undefined), id: checkId } };
  }

  /** The nodes the credential could not read as discovery last saw them, leaving out archived ones and the ones the user excluded (set on the node or inherited, as sync reads it). */
  async function unreadable(id: string): Promise<ScopeNodeRow[]> {
    const out: ScopeNodeRow[] = [];
    for (const n of await stores.sources.nodes(id)) {
      if (n.archived || n.access === 'ok') continue;
      if (deps.excluded !== undefined && (await deps.excluded({ level: n.level === 'repo' ? 'repo' : 'org', key: n.naturalKey }))) continue;
      out.push(n);
    }
    return out;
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

    rediscover,

    async test(id) {
      const testing = deps.credentialTesting;
      if (testing === undefined) throw new SourceError('unsupported', 'Testing a credential is not available here.');
      const row = await owned(id);
      const api = await testing.find(id, 'api');
      if (api === undefined) throw new SourceError('no-credential', 'No credential is set up for this source. Add one in Settings, then try again.');
      const platform = platformOf(row.platform);
      const src = refOf(row);
      const checks: CredentialCheck[] = [];
      let failure: Exclude<TestResultName, 'ok' | 'git-failed'> | undefined;
      let retryAt: number | undefined;
      let identity: IdentityDto | undefined;
      try {
        const connector = deps.connectors.list().find((c) => c.platform === row.platform);
        if (connector === undefined) throw new SourceError('no-connector', `No connector for ${row.platform} is installed.`);
        const tokens = await deps.credentials.tokenSource(src);
        if (tokens === undefined) throw new SourceError('no-credential', 'No credential is set up for this source. Add one in Settings, then try again.');
        identity = await connector.create(src, tokens).reads.getIdentity();
      } catch (error) {
        const said = failureCheck(error, 'identity');
        failure = said.failure;
        retryAt = said.retryAt;
        checks.push(said.check);
      }
      let expiresAt = api.expiresAt ?? undefined;
      if (identity !== undefined) {
        checks.push(identityOk(identity.login));
        // The places the credential could not read, named. What discovery stored may be old (the token may have been authorised since),
        // so the places it is about to call unreadable are asked about again first, with the same handling of limits as the checks above.
        let places = await unreadable(id);
        if (places.length > 0) {
          try {
            await rediscover(id);
            places = await unreadable(id);
          } catch (error) {
            const said = failureCheck(error, 'access');
            failure = said.failure;
            retryAt = said.retryAt;
            checks.push(said.check);
            places = [];
          }
        }
        const unreadableCheck = accessCheck(places.map((n) => ({ name: n.level === 'repo' ? n.naturalKey.slice(id.length + 1) : n.name, access: n.access })));
        if (unreadableCheck !== undefined) {
          failure = unreadableCheck.result;
          checks.push(unreadableCheck.check);
        }
        checks.push(scopesCheck(row.platform, identity.scopes));
        expiresAt = identity.tokenExpiresAt ?? expiresAt;
        checks.push(expiryCheck(expiresAt, now()));
      }

      // Git: one repository the source found, read with the git credential, when there is one.
      let gitResult: 'ok' | 'failed' | 'not-run' = 'not-run';
      let gitRepo: string | null = null;
      const git = identity === undefined ? undefined : await testing.find(id, 'git');
      if (git !== undefined) {
        const repo = (await stores.sources.nodes(id)).find((n) => n.level === 'repo' && n.access === 'ok' && !n.archived);
        const rest = repo?.naturalKey.slice(id.length + 1);
        const via = git.kind === 'ssh-key' || git.kind === 'ssh-agent' ? 'ssh' : 'https';
        const url = rest === undefined ? undefined : platform.remoteUrl?.(row.edition, row.baseUrl, rest, via);
        if (rest === undefined || url === undefined) {
          checks.push(gitSkipped(rest === undefined ? 'No repository has been found to read with git yet.' : 'Reading this platform over ssh is not tested here.'));
        } else {
          gitRepo = rest;
          const probe = await testing.probeGit(git.id, row.platform === 'ado' ? 'ado' : 'github', url);
          gitResult = probe.ok ? 'ok' : 'failed';
          checks.push(probe.ok ? gitOk(rest) : gitFailed(rest, probe.detail));
        }
      }

      const result = resultOf(checks, failure);
      const testedAt = now();
      // A rate limit or an answer that settles nothing says nothing about the credential: shown, not recorded.
      if (result === 'rate-limited' || result === 'inconclusive') {
        log.info('sources.tested', { sourceId: id, result });
        return { credentialId: api.id, result, checks, testedAt, ...(retryAt === undefined ? {} : { retryAt }) };
      }
      const said = checks.find((c) => !c.ok)?.phrase ?? 'It works.';
      await testing.recordStatus(api.id, {
        identityLogin: identity?.login ?? null, identityId: identity?.platformUserId ?? null, scopes: identity?.scopes === undefined ? null : [...identity.scopes],
        expiresAt: identity?.tokenExpiresAt ?? null, lastTestAt: testedAt, lastResult: result as CredentialResultName, lastResultDetail: said, gitResult, gitRepo,
      });
      if (git !== undefined && gitResult !== 'not-run') await testing.recordStatus(git.id, { lastTestAt: testedAt, lastResult: gitResult === 'ok' ? 'ok' : 'git-failed', lastResultDetail: gitResult === 'ok' ? 'It works.' : said, gitResult, gitRepo });
      log.info('sources.tested', { sourceId: id, result });
      return { credentialId: api.id, result, checks, testedAt };
    },

    async remove(id) {
      await owned(id);
      await stores.sources.remove(id);
      log.info('sources.removed', { sourceId: id });
    },
  };
}
