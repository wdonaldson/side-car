import { routes, type CredentialStatusView, type CredentialView } from '@prdash/shared';
import { ApiFailure, handler, type Handler } from '../../../api.js';
import { CredentialError, type CredentialErrorCode, type CredentialWithStatus, type CredentialsService } from '../app/service.js';
import type { CredentialStatusRow } from '../domain/store.js';

export interface CredentialHandlerDeps {
  service: CredentialsService;
}

const STATUS: Record<CredentialErrorCode, number> = {
  invalid: 400, 'looks-like-secret': 422, 'not-found': 404, duplicate: 409, 'not-available': 422, 'wrong-purpose': 422, 'bad-reference': 422,
};

async function translate<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    // The message is fixed words; the code is for the client. Neither holds any part of what was sent.
    if (error instanceof CredentialError) throw new ApiFailure(STATUS[error.code], error.code, error.message);
    throw error;
  }
}

/** What a panel shows of a test. Nothing here is a secret, and no field is text a platform wrote. */
export function statusView(s: CredentialStatusRow): CredentialStatusView {
  return {
    ...(s.identityLogin === null ? {} : { identityLogin: s.identityLogin }),
    ...(s.scopes === null ? {} : { scopes: [...s.scopes] }),
    ...(s.expiresAt === null ? {} : { expiresAt: s.expiresAt }),
    ...(s.permsWarning === null ? {} : { permsWarning: s.permsWarning }),
    ...(s.permsMode === null ? {} : { permsMode: s.permsMode }),
    ...(s.lastTestAt === null ? {} : { lastTestAt: s.lastTestAt }),
    ...(s.lastResult === null ? {} : { lastResult: s.lastResult }),
    ...(s.lastResultDetail === null ? {} : { lastResultDetail: s.lastResultDetail }),
    ...(s.gitResult === null ? {} : { gitResult: s.gitResult }),
    ...(s.gitRepo === null ? {} : { gitRepo: s.gitRepo }),
  };
}

export function credentialView({ credential: c, status }: CredentialWithStatus): CredentialView {
  return {
    id: c.id, name: c.name, scopeRef: c.scopeRef, purpose: c.purpose, kind: c.kind, locator: c.locator, holder: c.holder,
    ...(c.expiresAt === null ? {} : { expiresAt: c.expiresAt }), createdAt: c.createdAt,
    ...(status === undefined ? {} : { status: statusView(status) }),
  };
}

/** The routes behind Settings → Credentials: list, add, remove, and what the last test said. Each reply is checked against its schema before it is sent. */
export function credentialHandlers(deps: CredentialHandlerDeps): Handler[] {
  const { service } = deps;
  return [
    handler(routes.credentials, async () => ({ credentials: (await service.list()).map(credentialView) })),
    handler(routes.createCredential, ({ body }) => translate(async () => credentialView(await service.create(body)))),
    handler(routes.removeCredential, ({ body }) => translate(async () => {
      await service.remove(body.id);
      return { removed: true as const };
    })),
    handler(routes.credentialStatus, ({ query }) => translate(async () => {
      const status = await service.status(query.id);
      return status === undefined ? {} : statusView(status);
    })),
  ] as unknown as Handler[];
}
