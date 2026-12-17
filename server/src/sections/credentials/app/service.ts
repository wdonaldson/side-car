// The credentials service (F12 T012): the references a user has set up, the token source and git access each one gives, and what
// the last test of each said. It holds references and never a secret: a token is read at the moment of use, into a `Secret`, and
// goes no further than the call that asked for it (ADR-0005). Every text the service takes in is checked for a secret shape and
// refused without repeating it, so "no field takes a pasted secret" (AC-F12-1.2) holds for whatever route or caller reaches it.

import type { Logger, Secret } from '@prdash/core';
import type { TokenSource } from '@prdash/contracts';
import { readTokenFile } from '../adapters/file.js';
import { apiTokenAccess, sshAgentAccess, sshKeyAccess, type GitAccess, type GitPlatform } from '../adapters/git-access.js';
import { readCliToken } from '../adapters/cli-login.js';
import { probeGit, type GitProbeResult } from '../adapters/git-probe.js';
import type { KeychainPort } from '../adapters/keychain.js';
import type { RunTool } from '../adapters/run-tool.js';
import { CredentialUnavailable } from '../domain/errors.js';
import { KINDS, isHolder, isKind, isPurpose, type CredentialKindId, type CredentialPurpose, type Holder } from '../domain/kinds.js';
import { LOOKS_LIKE_SECRET, looksLikeSecret, parseLocator } from '../domain/locator.js';
import type { CredentialRefRow, CredentialStatusRow, CredentialStore } from '../domain/store.js';

export type CredentialErrorCode = 'invalid' | 'looks-like-secret' | 'not-found' | 'duplicate' | 'not-available' | 'wrong-purpose' | 'bad-reference';

/** Why the service refused. The message is fixed words and never holds any part of what was given. */
export class CredentialError extends Error {
  constructor(readonly code: CredentialErrorCode, message: string) {
    super(message);
    this.name = 'CredentialError';
  }
}

export interface CreateCredentialInput {
  name: string;
  scopeRef: string;
  purpose: CredentialPurpose;
  kind: CredentialKindId;
  locator: string;
  holder?: Holder;
  expiresAt?: number;
}

export interface CredentialWithStatus {
  credential: CredentialRefRow;
  status: CredentialStatusRow | undefined;
}

/** What a test or a use found out. Every field is optional: what is not named is kept as it was. Phrases are the caller's own words, never a platform's. */
export type StatusPatch = Partial<Omit<CredentialStatusRow, 'credentialRefId'>>;

/** What a git call needs: the environment and arguments, and the key file when the credential is one (for the probe's passphrase check). */
export interface GitCredential {
  access: GitAccess;
  keyPath?: string;
}

export interface CredentialsService {
  list(): Promise<CredentialWithStatus[]>;
  get(id: string): Promise<CredentialWithStatus | undefined>;
  /** The reference at exactly this scope and purpose, not an inherited one. */
  find(scopeRef: string, purpose: CredentialPurpose): Promise<CredentialRefRow | undefined>;
  /** Checks every field, then stores the reference. Throws `CredentialError`; nothing is stored when it does. */
  create(input: CreateCredentialInput): Promise<CredentialWithStatus>;
  /** Removes the reference and its status. */
  remove(id: string): Promise<void>;
  /** What the last test said, or undefined when there has been none. Throws `not-found` for a reference that does not exist. */
  status(id: string): Promise<CredentialStatusRow | undefined>;
  recordStatus(id: string, patch: StatusPatch): Promise<CredentialStatusRow>;
  /** A token source for an `api` reference. Each `getToken()` reads the secret now; nothing is kept between calls. */
  tokenSource(id: string): Promise<TokenSource>;
  /** How git reaches a repository with a `git` reference. `platform` picks the user name an HTTPS call sends. */
  gitAccess(id: string, platform: GitPlatform): Promise<GitCredential>;
  /**
   * Can this `git` credential read the repository at `url`? An HTTPS url must carry no user name or password. The answer is the
   * probe's, in fixed words; a credential that cannot be read is a failed probe that says so.
   */
  probeGit(id: string, platform: GitPlatform, url: string): Promise<GitProbeResult>;
}

export interface CredentialsDeps {
  store: CredentialStore;
  /** The one local principal that owns the references. */
  ownerId: string;
  keychain: KeychainPort;
  run: RunTool;
  /** Where the askpass helper is, written out if it is not there (`installAskpass`). Called only for an HTTPS git call. */
  askpassPath: () => Promise<string>;
  /** What `~/` becomes in a path, once, when a reference is created. */
  home?: string;
  now: () => number;
  ulid: () => string;
  log?: Logger;
}

const silent: Logger = {
  trace: () => undefined, debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined, fatal: () => undefined,
  child: () => silent,
};

const MAX_NAME = 100;
const MAX_SCOPE = 300;
const hasControl = (text: string): boolean => [...text].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f);
const invalid = (message: string): CredentialError => new CredentialError('invalid', message);
const notFound = (): CredentialError => new CredentialError('not-found', 'There is no such credential.');
const secretShaped = (): CredentialError => new CredentialError('looks-like-secret', LOOKS_LIKE_SECRET);

/** Every text a caller can give is checked first, so a secret pasted into any of them is refused as a secret and named by no field. */
function refuseSecrets(...texts: readonly (string | undefined)[]): void {
  if (texts.some((t) => t !== undefined && looksLikeSecret(t))) throw secretShaped();
}

export function createCredentialsService(deps: CredentialsDeps): CredentialsService {
  const { store, ownerId, now } = deps;
  const log = deps.log ?? silent;

  async function row(id: string): Promise<CredentialRefRow> {
    refuseSecrets(id);
    const found = await store.get(id);
    if (found === undefined || found.ownerId !== ownerId) throw notFound();
    return found;
  }

  /** Reads the secret of an `api` reference now. Throws `CredentialUnavailable` when it cannot. */
  async function read(ref: CredentialRefRow): Promise<{ secret: Secret; expiresAt?: number }> {
    const parsed = parseLocator(ref.kind, ref.locator, deps.home === undefined ? {} : { home: deps.home });
    if (!parsed.ok) throw new CredentialUnavailable('unreadable', ref.name);
    const p = parsed.value;
    switch (p.kind) {
      case 'file':
        return { secret: await readTokenFile(p.path, ref.name) };
      case 'keychain':
        return { secret: await deps.keychain.read({ service: p.service, ...(p.account === undefined ? {} : { account: p.account }) }, ref.name) };
      case 'cli-login': {
        const token = await readCliToken({ tool: p.tool, ...(p.host === undefined ? {} : { host: p.host }) }, ref.name, deps.run);
        return token.expiresAt === undefined ? { secret: token.secret } : { secret: token.secret, expiresAt: token.expiresAt };
      }
      default:
        throw new CredentialUnavailable('unreadable', ref.name);
    }
  }

  const view = async (ref: CredentialRefRow): Promise<CredentialWithStatus> => ({ credential: ref, status: await store.status(ref.id) });

  return {
    async list() {
      const refs = await store.list(ownerId);
      const statuses = new Map((await store.statuses(ownerId)).map((s) => [s.credentialRefId, s]));
      return refs.map((credential) => ({ credential, status: statuses.get(credential.id) }));
    },

    async get(id) {
      const found = await store.get(id);
      return found === undefined || found.ownerId !== ownerId ? undefined : view(found);
    },

    find: (scopeRef, purpose) => store.forScope(ownerId, scopeRef, purpose),

    async create(input) {
      // The secret check comes before every other: a token in any field is refused as one, and the answer names no field.
      refuseSecrets(input.name, input.scopeRef, input.locator, input.kind, input.purpose, input.holder);
      const name = input.name.trim();
      if (name === '' || name.length > MAX_NAME || hasControl(name)) throw invalid(`Give the credential a name of 1 to ${MAX_NAME} characters.`);
      const scopeRef = input.scopeRef.trim();
      if (scopeRef === '' || scopeRef.length > MAX_SCOPE || hasControl(scopeRef)) throw invalid('Name the source, organisation, project or repository this applies to.');
      if (!isKind(input.kind) || !isPurpose(input.purpose)) throw invalid('That kind of credential is not known.');
      const holder = input.holder ?? 'personal';
      if (!isHolder(holder)) throw invalid('Say whose account it is: yours, a service account, or shared.');
      if (input.expiresAt !== undefined && !Number.isFinite(input.expiresAt)) throw invalid('The expiry date is not a date.');
      const kind = KINDS[input.kind];
      if (input.kind === 'github-app') throw new CredentialError('not-available', 'Signing in with a GitHub App is not part of this version. Use a token file, a keychain item or a command-line login.');
      if (!kind.purposes.includes(input.purpose)) throw new CredentialError('wrong-purpose', `${kind.label} cannot be used for ${input.purpose === 'api' ? 'the platform API' : 'git'}.`);

      const parsed = parseLocator(input.kind, input.locator, deps.home === undefined ? {} : { home: deps.home });
      if (!parsed.ok) throw parsed.error.code === 'looks-like-secret' || parsed.error.code === 'too-long' ? secretShaped() : invalid(parsed.error.message);

      if (parsed.value.kind === 'api-token') {
        const api = await store.get(parsed.value.referenceId);
        if (api === undefined || api.ownerId !== ownerId || api.purpose !== 'api' || api.scopeRef !== scopeRef) {
          throw new CredentialError('bad-reference', 'Pick an API credential set up for this same source, organisation, project or repository.');
        }
      }

      const at = now();
      const created: CredentialRefRow = {
        id: deps.ulid(), ownerId, name, scopeRef, purpose: input.purpose, kind: input.kind, locator: parsed.value.locator, holder,
        expiresAt: input.expiresAt ?? null, createdAt: at, updatedAt: at,
      };
      if (!(await store.put(created))) throw new CredentialError('duplicate', 'This place already has a credential for that purpose. Remove it first to set up another.');
      log.info('credential.created', { id: created.id, kind: created.kind, purpose: created.purpose });
      return { credential: created, status: undefined };
    },

    async remove(id) {
      const ref = await row(id);
      // A git credential that borrows this one's token cannot outlive it.
      if (ref.purpose === 'api') {
        const users = (await store.list(ownerId)).filter((r) => r.kind === 'api-token' && r.locator === ref.id);
        for (const user of users) await store.remove(user.id);
      }
      await store.remove(ref.id);
      log.info('credential.removed', { id: ref.id, kind: ref.kind, purpose: ref.purpose });
    },

    async status(id) {
      const ref = await row(id);
      return store.status(ref.id);
    },

    async recordStatus(id, patch) {
      const ref = await row(id);
      const before = await store.status(ref.id);
      const next: CredentialStatusRow = {
        credentialRefId: ref.id, identityLogin: null, identityId: null, scopes: null, expiresAt: null, permsWarning: null, permsMode: null,
        lastTestAt: null, lastResult: null, lastResultDetail: null, gitResult: null, gitRepo: null,
        ...before, ...patch,
      };
      await store.putStatus(next);
      return next;
    },

    async tokenSource(id) {
      const ref = await row(id);
      if (ref.purpose !== 'api') throw new CredentialError('wrong-purpose', 'That credential is for git, not for the platform API.');
      return {
        async getToken() {
          const { secret, expiresAt } = await read(ref);
          return { reveal: () => secret.reveal(), ...(expiresAt === undefined ? {} : { expiresAt }) };
        },
      };
    },

    async probeGit(id, platform, url) {
      let access: GitCredential;
      try {
        access = await this.gitAccess(id, platform);
      } catch (e) {
        if (e instanceof CredentialUnavailable || e instanceof CredentialError) return { ok: false, reason: 'failed', detail: e.message };
        throw e;
      }
      return probeGit(deps.run, { url, access: access.access, ...(access.keyPath === undefined ? {} : { keyPath: access.keyPath }) });
    },

    async gitAccess(id, platform) {
      const ref = await row(id);
      if (ref.purpose !== 'git') throw new CredentialError('wrong-purpose', 'That credential is for the platform API, not for git.');
      const parsed = parseLocator(ref.kind, ref.locator, deps.home === undefined ? {} : { home: deps.home });
      if (!parsed.ok) throw new CredentialUnavailable('unreadable', ref.name);
      switch (parsed.value.kind) {
        case 'ssh-key':
          return { access: sshKeyAccess(parsed.value.path), keyPath: parsed.value.path };
        case 'ssh-agent':
          return { access: sshAgentAccess() };
        case 'api-token': {
          const api = await store.get(parsed.value.referenceId);
          if (api === undefined) throw new CredentialUnavailable('missing', ref.name);
          const { secret } = await read(api);
          return { access: apiTokenAccess(secret, platform, await deps.askpassPath()) };
        }
        default:
          throw new CredentialUnavailable('unreadable', ref.name);
      }
    },
  };
}
