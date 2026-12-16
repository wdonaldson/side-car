/** What every extension carries (mirrors `Extension` in @prdash/contracts, which depends on core). */
export interface Registrable {
  readonly id: string;
  readonly contract: string;
  /** Semver of the contract the extension was written against. */
  readonly contractVersion: string;
}

export type RegistryErrorCode =
  | 'invalid-id'
  | 'invalid-version'
  | 'wrong-contract'
  | 'duplicate-id'
  | 'incompatible-major'
  | 'newer-minor';

export class RegistryError extends Error {
  constructor(
    readonly code: RegistryErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'RegistryError';
  }
}

/** One registry per contract, filled only from `server/src/registrations.ts` (ADR-0013). */
export interface Registry<T extends Registrable> {
  readonly contract: T['contract'];
  readonly hostVersion: string;
  /** Throws `RegistryError`: wrong contract, duplicate id, different major, or minor newer than the host's. */
  register(ext: T): void;
  get(id: string): T | undefined;
  /** In registration order. */
  list(): readonly T[];
}

export interface RegistryOptions<T extends Registrable> {
  contract: T['contract'];
  /** The contract version this build implements, e.g. `SOURCE_CONNECTOR_CONTRACT_VERSION`. */
  hostVersion: string;
}

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

function parse(version: string, what: string): readonly [number, number] {
  const m = SEMVER.exec(version);
  if (!m) throw new RegistryError('invalid-version', `${what} "${version}" is not a semver (x.y.z)`);
  return [Number(m[1]), Number(m[2])];
}

export function createRegistry<T extends Registrable>(options: RegistryOptions<T>): Registry<T> {
  const { contract, hostVersion } = options;
  const [hostMajor, hostMinor] = parse(hostVersion, `Host version for ${contract}`);
  const byId = new Map<string, T>();

  return {
    contract,
    hostVersion,
    register(ext) {
      if (typeof ext.id !== 'string' || ext.id.trim() === '') {
        throw new RegistryError('invalid-id', `A ${contract} extension needs a non-empty id`);
      }
      if (ext.contract !== contract) {
        throw new RegistryError(
          'wrong-contract',
          `"${ext.id}" is a ${String(ext.contract)} extension and cannot register as ${contract}`,
        );
      }
      const [major, minor] = parse(ext.contractVersion, `contractVersion of ${contract} "${ext.id}"`);
      if (major !== hostMajor) {
        throw new RegistryError(
          'incompatible-major',
          `${contract} "${ext.id}" targets contract ${ext.contractVersion}, but the host implements ${hostVersion}: major versions differ`,
        );
      }
      if (minor > hostMinor) {
        throw new RegistryError(
          'newer-minor',
          `${contract} "${ext.id}" targets contract ${ext.contractVersion}, newer than the host's ${hostVersion}`,
        );
      }
      if (byId.has(ext.id)) {
        throw new RegistryError('duplicate-id', `A ${contract} extension with id "${ext.id}" is already registered`);
      }
      byId.set(ext.id, ext);
    },
    get: (id) => byId.get(id),
    list: () => [...byId.values()],
  };
}
