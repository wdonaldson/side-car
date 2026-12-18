import { CredentialsPanel, createChanges } from '../sections/credentials/index.js';
import { browserLive } from '../sections/sync/index.js';
import type { WebContribution } from './context.js';

/** The Credentials and Sources panels tell each other when a credential or a source changes, so neither shows a stale row. */
export const changes = createChanges();

export const credentialsWeb: WebContribution = {
  settingsPanels: [{ order: 10, render: (api) => <CredentialsPanel api={api} changes={changes} live={browserLive} /> }],
};
