import { ApiError, type ApiClient, type CredentialView, type SourceView, type TestSourceResponse } from '@prdash/shared';

export const NOW = Date.UTC(2026, 11, 17, 10, 0, 0);
const DAY = 86_400_000;

const status = (s: NonNullable<CredentialView['status']>): NonNullable<CredentialView['status']> => s;

export const GITHUB_FILE: CredentialView = {
  id: '01ARZ3NDEKTSV4RRFFQ69G5FA1', name: 'Contoso token file', scopeRef: 'gh:github.com', purpose: 'api', kind: 'file', locator: '/home/priya/.config/prdash/github-token', holder: 'personal', createdAt: NOW - 5 * DAY,
  status: status({ identityLogin: 'priya-raman', scopes: ['repo', 'read:org'], lastTestAt: NOW - 3_600_000, lastResult: 'ok', lastResultDetail: 'It works.', gitResult: 'not-run' }),
};
export const GH_LOGIN: CredentialView = { id: '01ARZ3NDEKTSV4RRFFQ69G5FA2', name: 'gh login', scopeRef: 'gh:ghe.contoso.test', purpose: 'api', kind: 'cli-login', locator: 'gh ghe.contoso.test', holder: 'personal', createdAt: NOW - 2 * DAY };
export const ADO_KEYCHAIN: CredentialView = {
  id: '01ARZ3NDEKTSV4RRFFQ69G5FA3', name: 'Fabrikam keychain item', scopeRef: 'ado:dev.azure.com/fabrikam', purpose: 'api', kind: 'keychain', locator: 'prdash-ado|tomas', holder: 'service', expiresAt: NOW + 6 * DAY, createdAt: NOW - 20 * DAY,
  status: status({ lastTestAt: NOW - 2 * DAY, lastResult: 'rejected', lastResultDetail: 'The platform rejected this credential.' }),
};
export const GIT_KEY: CredentialView = {
  id: '01ARZ3NDEKTSV4RRFFQ69G5FA4', name: 'Contoso ssh key', scopeRef: 'gh:github.com', purpose: 'git', kind: 'ssh-key', locator: '/home/priya/.ssh/id_ed25519', holder: 'personal', createdAt: NOW - 4 * DAY,
  status: status({ permsWarning: 'group-readable', permsMode: '0640', lastTestAt: NOW - 3_600_000, lastResult: 'git-failed', lastResultDetail: 'Git cannot read contoso/web-app: the key was refused.', gitResult: 'failed', gitRepo: 'contoso/web-app' }),
};
export const EXPIRED: CredentialView = { ...GITHUB_FILE, id: '01ARZ3NDEKTSV4RRFFQ69G5FA5', name: 'Acme old token', scopeRef: 'gh:acme.ghe.com', expiresAt: NOW - 3 * DAY, status: status({ lastTestAt: NOW - DAY, lastResult: 'unavailable', lastResultDetail: 'The credential "Acme old token" is unavailable: the file is missing.' }) };

export const GITHUB_SOURCE: SourceView = { id: 'gh:github.com', platform: 'github', edition: 'github.com', baseUrl: 'https://github.com', displayName: 'github.com', addedAt: NOW - DAY, lastDiscoveredAt: NOW - 60_000, access: 'ok', nodes: [] };
export const GHES_SOURCE: SourceView = { ...GITHUB_SOURCE, id: 'gh:ghe.contoso.test', edition: 'ghes', baseUrl: 'https://ghe.contoso.test', displayName: 'ghe.contoso.test' };

export const TEST_OK: TestSourceResponse = {
  credentialId: GITHUB_FILE.id, result: 'ok', testedAt: NOW,
  checks: [
    { id: 'identity', ok: true, phrase: 'Signed in as priya-raman.' },
    { id: 'scopes', ok: true, phrase: 'It may do: repo, read:org.' },
    { id: 'expiry', ok: true, phrase: 'No expiry date is known.' },
    { id: 'git', ok: true, phrase: 'Git can read contoso/web-app.' },
  ],
};
export const TEST_REJECTED: TestSourceResponse = {
  credentialId: GITHUB_FILE.id, result: 'rejected', testedAt: NOW,
  checks: [{ id: 'identity', ok: false, phrase: 'The platform rejected this credential.', action: 'Renew the token, update where it is kept, then Test again.' }],
};
export const TEST_RATE_LIMITED: TestSourceResponse = {
  credentialId: GITHUB_FILE.id, result: 'rate-limited', testedAt: NOW, retryAt: NOW + 5 * 60_000,
  checks: [{ id: 'identity', ok: false, phrase: 'The platform is limiting requests, so this could not be tested. It allows more at 10:05 UTC.', action: 'Wait, then Test again.' }],
};

export interface FakeCredentialsOptions {
  credentials?: CredentialView[];
  sources?: SourceView[];
  failList?: boolean;
  /** What the next add answers instead of succeeding. */
  failCreate?: ApiError;
  /** What Test answers. */
  test?: TestSourceResponse | ApiError;
}

type Calls = { created: unknown[]; removed: string[]; tested: string[] };

/** An in-memory stand-in for the credential routes, the sources list and Test. Fictional data. */
export function fakeCredentialsApi(opts: FakeCredentialsOptions = {}): Pick<ApiClient, 'credentials' | 'createCredential' | 'removeCredential' | 'sources' | 'testSource'> & Calls {
  let rows = structuredClone(opts.credentials ?? [GITHUB_FILE, GIT_KEY, ADO_KEYCHAIN]);
  let failList = opts.failList === true;
  const calls: Calls = { created: [], removed: [], tested: [] };
  let n = 0;
  return {
    ...calls,
    credentials: () => {
      if (failList) {
        failList = false;
        return Promise.reject(new ApiError(500, 'error', 'The service did not answer.'));
      }
      return Promise.resolve({ credentials: structuredClone(rows) });
    },
    createCredential: (body) => {
      calls.created.push(body);
      if (opts.failCreate !== undefined) return Promise.reject(opts.failCreate);
      const row: CredentialView = { id: `01ARZ3NDEKTSV4RRFFQ69G5N${String(++n).padStart(2, '0')}`, name: body.name, scopeRef: body.scopeRef, purpose: body.purpose, kind: body.kind, locator: body.locator, holder: body.holder ?? 'personal', ...(body.expiresAt === undefined ? {} : { expiresAt: body.expiresAt }), createdAt: NOW };
      rows = [...rows, row];
      return Promise.resolve(row);
    },
    removeCredential: ({ id }) => {
      calls.removed.push(id);
      rows = rows.filter((r) => r.id !== id);
      return Promise.resolve({ removed: true });
    },
    sources: () => Promise.resolve({ sources: structuredClone(opts.sources ?? [GITHUB_SOURCE, GHES_SOURCE]) }),
    testSource: ({ id }) => {
      calls.tested.push(id);
      const t = opts.test ?? TEST_OK;
      return t instanceof ApiError ? Promise.reject(t) : Promise.resolve(t);
    },
  };
}
