import { SourcesPanel, SyncBanner, SyncChip, browserLive } from '../sections/sync/index.js';
import { changes } from './credentials.contribution.js';
import type { WebContribution } from './context.js';

export const syncWeb: WebContribution = {
  live: browserLive,
  settingsPanels: [{ order: 20, render: (api) => <SourcesPanel api={api} changes={changes} /> }],
  barStatus: (api) => <SyncChip api={api} />,
  notice: (api, { openSettings }) => <SyncBanner api={api} onReconnect={openSettings} />,
};
