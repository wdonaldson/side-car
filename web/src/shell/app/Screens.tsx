import type { ReactNode, Ref } from 'react';
import type { ApiClient } from '@prdash/shared';
import { Button } from '../../ui/index.js';
import { ErrorState, LoadingRows, NoDataFor } from '../../ui/index.js';
import { DatabaseRows, MigrationList, useVersion } from './InstallInfo.js';
import { ScreenHeader } from './ScreenHeader.js';
import { TAB_LABEL, type Place } from './routes.js';

interface ScreenProps {
  titleRef: Ref<HTMLHeadingElement>;
  place: Place;
  go: (place: Place) => void;
  back: () => void;
  backTo: string | null;
}

/**
 * Focus, Full queue and Team health are placeholders until their sections register a screen. They say why they are empty through the
 * one component (`NoDataFor`), never in a sentence of their own (AC-F18-8.7). Focus says it is not built yet (F03's PR that mounts it
 * registers a screen, and this placeholder stops being used).
 */
export function FocusScreen({ titleRef }: ScreenProps) {
  return (
    <section className="app-screen">
      <ScreenHeader title={TAB_LABEL.focus} titleRef={titleRef} />
      <NoDataFor view="focus" facts={{ planned: true }} />
    </section>
  );
}

export function QueueScreen({ titleRef, go, place }: ScreenProps) {
  const q = place.params['q'] ?? '';
  return (
    <section className="app-screen">
      <ScreenHeader title={TAB_LABEL.queue} titleRef={titleRef} />
      <NoDataFor view="queue" {...(q === '' ? {} : { facts: { total: 1, filteredOut: 1, filters: `"${q}"` } })} onClearFilters={() => go({ tab: 'queue', params: {} })} />
    </section>
  );
}

export function HealthScreen({ titleRef, back, backTo }: ScreenProps) {
  return (
    <section className="app-screen">
      <ScreenHeader title={TAB_LABEL.health} titleRef={titleRef} backTo={backTo} onBack={back} />
      <NoDataFor view="health" />
    </section>
  );
}

/** Where Settings is, for the panels in it that follow the address (the criteria editor opens the criterion `crit=` names): its parameters, and a way to change them. */
export interface SettingsPlace {
  readonly params: Readonly<Record<string, string>>;
  /** Change the address's parameters within Settings (a new history entry, so Back returns to what was open). */
  setParams: (params: Readonly<Record<string, string>>) => void;
}

export function SettingsScreen({ api, panels, titleRef, go, back, backTo, place }: ScreenProps & { api: ApiClient; panels?: ((api: ApiClient, place: SettingsPlace) => ReactNode) | undefined }) {
  const [load, retry] = useVersion(api);
  return (
    <section className="app-screen">
      <ScreenHeader title={TAB_LABEL.settings} titleRef={titleRef} backTo={backTo} onBack={back} />
      {panels === undefined ? null : (
        <div className="app-about">
          <section className="app-card app-card--wide" aria-label="Sources">
            {panels(api, { params: place.params, setParams: (params) => go({ tab: 'settings', params }) })}
          </section>
        </div>
      )}
      <div className="app-screen__actions">
        <Button onClick={() => go({ tab: 'about', params: {} })} icon="info">
          About this tool
        </Button>
      </div>
      <div className="app-about">
        <section className="app-card" aria-labelledby="settings-install">
          <h2 id="settings-install">This install</h2>
          {load.state === 'loading' ? (
            <LoadingRows count={2} label="Loading the running version" />
          ) : load.state === 'failed' ? (
            <ErrorState tone="warning" title="Could not read the running version" hint={load.message}>
              <Button variant="primary" onClick={retry}>
                Try again
              </Button>
            </ErrorState>
          ) : (
            <dl>
              <dt>Running version</dt>
              <dd>{load.info.version}</dd>
              <DatabaseRows schema={load.info.schema} />
            </dl>
          )}
        </section>
        {load.state === 'ready' ? (
          <section className="app-card" aria-labelledby="settings-migrations">
            <h2 id="settings-migrations">Latest database migrations</h2>
            <MigrationList schema={load.info.schema} headingId="settings-migrations" />
          </section>
        ) : null}
      </div>
    </section>
  );
}
