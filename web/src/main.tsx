import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './theme/tokens.css';
import { CredentialsPanel, createChanges } from './sections/credentials/index.js';
import { CriteriaPanel, scopeFromAddress, scopeToAddress } from './sections/criteria/index.js';
import { historyScreen } from './sections/activity/index.js';
import { IdentityPanel } from './sections/directory/index.js';
import { ActionColumn } from './sections/actions/index.js';
import { QueuePanel, createQueueScreen } from './sections/ranking/index.js';
import { SourcesPanel, SyncBanner, SyncChip, browserLive } from './sections/sync/index.js';
import { Shell } from './shell/Shell.js';

// The screens the sections give the shell (F02 decision 13): the composition root is the one place that knows them all.
const SCREENS = [createQueueScreen({ actions: (item) => <ActionColumn author={item.author} /> }), historyScreen];

// The Credentials and Sources panels tell each other when a credential or a source changes, so neither shows a stale row.
const changes = createChanges();

const root = document.getElementById('root');
if (root === null) throw new Error('missing #root');
createRoot(root).render(
  <StrictMode>
    <Shell screens={SCREENS} settingsPanels={(api, place) => (
      <>
        <CredentialsPanel api={api} changes={changes} live={browserLive} />
        <SourcesPanel api={api} changes={changes} />
        <QueuePanel api={api} />
        <IdentityPanel api={api} live={browserLive} />
        <CriteriaPanel
          api={api}
          live={browserLive}
          crit={place.params['crit']}
          scope={scopeFromAddress(place.params['scope'])}
          onCrit={(id) => place.setParams(id === undefined ? { scope: place.params['scope'] ?? 'global', stab: 'criteria' } : { scope: place.params['scope'] ?? 'global', stab: 'criteria', crit: id })}
          onScope={(next) => place.setParams({ scope: scopeToAddress(next), stab: 'criteria' })}
        />
      </>
    )} barStatus={(api) => <SyncChip api={api} />} notice={(api, { openSettings }) => <SyncBanner api={api} onReconnect={openSettings} />} />
  </StrictMode>,
);
