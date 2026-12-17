import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './theme/tokens.css';
import { SourcesPanel, SyncChip } from './sections/sync/index.js';
import { Shell } from './shell/Shell.js';

const root = document.getElementById('root');
if (root === null) throw new Error('missing #root');
createRoot(root).render(
  <StrictMode>
    <Shell settingsPanels={(api) => <SourcesPanel api={api} />} barStatus={(api) => <SyncChip api={api} />} />
  </StrictMode>,
);
