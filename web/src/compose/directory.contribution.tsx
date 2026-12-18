import { IdentityPanel } from '../sections/directory/index.js';
import { browserLive } from '../sections/sync/index.js';
import type { WebContribution } from './context.js';

export const directoryWeb: WebContribution = {
  settingsPanels: [{ order: 40, render: (api) => <IdentityPanel api={api} live={browserLive} /> }],
};
