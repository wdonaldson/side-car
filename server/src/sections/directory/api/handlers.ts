import { routes, type DirectoryResponse } from '@prdash/shared';
import { ApiFailure, handler, type Handler } from '../../../api.js';
import { LinkingError, type DirectoryView, type LinkingErrorCode, type LinkingService } from '../app/linking.js';

export interface DirectoryHandlerDeps {
  service: LinkingService;
  /** Source id to the name the Sources panel shows, for the accounts of the sources that are connected. */
  sourceNames(): Promise<ReadonlyMap<string, string>>;
}

const STATUS: Record<LinkingErrorCode, number> = { 'not-found': 404, 'same-account': 400, 'not-a-person': 422 };

async function translate<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof LinkingError) throw new ApiFailure(STATUS[error.code], error.code, error.message);
    throw error;
  }
}

/** What the identity panel shows. Optional fields are left out when the platform did not say; nothing here is a secret. */
export function directoryView(view: DirectoryView, names: ReadonlyMap<string, string>): DirectoryResponse {
  return {
    accounts: view.accounts.map((a) => ({
      sourceId: a.sourceId, sourceName: names.get(a.sourceId) ?? a.sourceId, platformUserId: a.platformUserId, login: a.login,
      ...(a.displayName === null ? {} : { displayName: a.displayName }), ...(a.email === null ? {} : { email: a.email }),
      ...(a.emailVerified === null ? {} : { emailVerified: a.emailVerified }), kind: a.kind, isMe: a.isMe, personId: a.personId,
    })),
    people: view.people.map((p) => ({ id: p.id, displayName: p.displayName, accounts: p.accounts })),
    suggestions: view.suggestions.map((s) => ({ a: s.a, b: s.b, email: s.email, basis: s.basis })),
  };
}

/** The routes behind the identity panel: who I am on each source, who is one person, and link and unlink (AC-F01-6.2). */
export function directoryHandlers(deps: DirectoryHandlerDeps): Handler[] {
  const { service } = deps;
  const answer = async (view: DirectoryView): Promise<DirectoryResponse> => directoryView(view, await deps.sourceNames());
  return [
    handler(routes.directory, async () => answer(await service.view())),
    handler(routes.linkAccounts, ({ body }) => translate(async () => answer(await service.confirm(body.a, body.b)))),
    handler(routes.unlinkAccount, ({ body }) => translate(async () => answer(await service.unlink(body.sourceId, body.platformUserId)))),
  ] as unknown as Handler[];
}
