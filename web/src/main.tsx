import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './theme/tokens.css';
import { IdentityPanel } from './sections/directory/index.js';
import { queueScreen } from './sections/ranking/index.js';
import { SourcesPanel, SyncChip, browserLive } from './sections/sync/index.js';
import { Shell } from './shell/Shell.js';

// The screens the sections give the shell (F02 decision 13): the composition root is the one place that knows them all.
const SCREENS = [queueScreen];

const root = document.getElementById('root');
if (root === null) throw new Error('missing #root');
createRoot(root).render(
  <StrictMode>
    <Shell screens={SCREENS} settingsPanels={(api) => (
      <>
        <SourcesPanel api={api} />
        <IdentityPanel api={api} live={browserLive} />
      </>
    )} barStatus={(api) => <SyncChip api={api} />} />
  </StrictMode>,
);
