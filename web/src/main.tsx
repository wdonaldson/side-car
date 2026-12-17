import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './theme/tokens.css';
import { CredentialsPanel } from './sections/credentials/index.js';
import { historyScreen } from './sections/activity/index.js';
import { IdentityPanel } from './sections/directory/index.js';
import { queueScreen } from './sections/ranking/index.js';
import { SourcesPanel, SyncBanner, SyncChip, browserLive } from './sections/sync/index.js';
import { Shell } from './shell/Shell.js';

// The screens the sections give the shell (F02 decision 13): the composition root is the one place that knows them all.
const SCREENS = [queueScreen, historyScreen];

const root = document.getElementById('root');
if (root === null) throw new Error('missing #root');
createRoot(root).render(
  <StrictMode>
    <Shell screens={SCREENS} settingsPanels={(api) => (
      <>
        <CredentialsPanel api={api} />
        <SourcesPanel api={api} />
        <IdentityPanel api={api} live={browserLive} />
      </>
    )} barStatus={(api) => <SyncChip api={api} />} notice={(api, { openSettings }) => <SyncBanner api={api} onReconnect={openSettings} />} />
  </StrictMode>,
);
