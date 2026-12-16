import type { PrKey } from '@prdash/contracts';
import { routes } from '@prdash/shared';
import { ApiFailure, handler, type Handler } from '../../api.js';
import { createActions, IntentRefused, type ActionsDeps } from './actions.js';

/**
 * The write path's routes: `intent` (the UI's click) and the sample write. They are the section's only public
 * surface; the minting and redeeming functions stay inside it, so a worker, an agent run or a criterion has no way
 * to call them (and no launch token to call the route).
 */
export function actionHandlers(deps: ActionsDeps): Handler[] {
  const actions = createActions(deps);

  const intent = handler(routes.intent, ({ body, session }) => {
    try {
      return actions.mintIntent(session, body);
    } catch (error) {
      if (error instanceof IntentRefused) throw new ApiFailure(error.code === 'too-many-pending' ? 429 : 400, error.code, error.message);
      throw error;
    }
  });

  const sample = handler(routes.sampleAction, async ({ body, session }) => {
    const res = await actions.act(body.actionId, session, { kind: 'comment', prKey: body.pr as PrKey, params: { body: body.body } });
    if (!res.ok) throw new ApiFailure(403, `action-id-${res.reason}`, `this action id cannot be used: ${res.reason}`);
    const { outcome } = res;
    if (outcome.kind === 'succeeded') return { outcome: 'succeeded' as const, platformRef: outcome.platformRef };
    return { outcome: outcome.kind, reason: outcome.kind === 'refused' ? outcome.reason : outcome.error };
  });

  return [intent as Handler, sample as Handler];
}
