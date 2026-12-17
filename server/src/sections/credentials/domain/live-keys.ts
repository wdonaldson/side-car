import type { ChangeEvent } from '@prdash/contracts';
import { LIVE_KEY_CREDENTIALS } from '@prdash/shared';

/** What a change event means for the open UI (F12 FR-011): a credential's status changed, so Settings → Credentials reads again. Other events say nothing here. */
export function credentialLiveKeys(event: Pick<ChangeEvent, 'kind'>): string[] {
  return event.kind === 'credential.status.changed' ? [LIVE_KEY_CREDENTIALS] : [];
}
