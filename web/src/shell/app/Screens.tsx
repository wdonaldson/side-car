import type { Ref } from 'react';
import { Button } from '../Button.js';
import { EmptyState } from '../states.js';
import { ScreenHeader } from './ScreenHeader.js';
import { TAB_LABEL, type Place } from './routes.js';

interface ScreenProps {
  titleRef: Ref<HTMLHeadingElement>;
  place: Place;
  go: (place: Place) => void;
  back: () => void;
  backTo: string | null;
}

const NO_SOURCE = 'No source is connected yet, so there is nothing to rank. Connect GitHub or Azure DevOps in Settings.';

/** Focus, Full queue, Team health and Settings are empty states for now: each says what is empty and why, and offers a way out (AC-F18-3.4). */
export function FocusScreen({ titleRef, go }: ScreenProps) {
  return (
    <section className="app-screen" >
      <ScreenHeader title={TAB_LABEL.focus} titleRef={titleRef} />
      <EmptyState title="Nothing to review yet" hint={NO_SOURCE}>
        <Button variant="primary" onClick={() => go({ tab: 'settings', params: {} })}>
          Open Settings
        </Button>
      </EmptyState>
    </section>
  );
}

export function QueueScreen({ titleRef, go, place }: ScreenProps) {
  const q = place.params['q'] ?? '';
  return (
    <section className="app-screen">
      <ScreenHeader title={TAB_LABEL.queue} titleRef={titleRef} />
      {q === '' ? (
        <EmptyState title="The Full queue is empty" hint={NO_SOURCE}>
          <Button variant="primary" onClick={() => go({ tab: 'settings', params: {} })}>
            Open Settings
          </Button>
        </EmptyState>
      ) : (
        <EmptyState title={`No pull requests match "${q}"`} hint="The Full queue has no pull requests yet, so nothing can match.">
          <Button onClick={() => go({ tab: 'queue', params: {} })}>Clear search</Button>
        </EmptyState>
      )}
    </section>
  );
}

export function HealthScreen({ titleRef, go, back, backTo }: ScreenProps) {
  return (
    <section className="app-screen">
      <ScreenHeader title={TAB_LABEL.health} titleRef={titleRef} backTo={backTo} onBack={back} />
      <EmptyState title="No team data yet" hint="Team health is built from the pull requests of your connected sources. None are connected yet.">
        <Button variant="primary" onClick={() => go({ tab: 'settings', params: {} })}>
          Open Settings
        </Button>
      </EmptyState>
    </section>
  );
}

export function SettingsScreen({ titleRef, go, back, backTo }: ScreenProps) {
  return (
    <section className="app-screen">
      <ScreenHeader title={TAB_LABEL.settings} titleRef={titleRef} backTo={backTo} onBack={back} />
      <EmptyState title="Nothing to configure yet" hint="Settings appear here as the features they configure arrive.">
        <Button onClick={() => go({ tab: 'about', params: {} })} icon="info">
          About this tool
        </Button>
      </EmptyState>
    </section>
  );
}
