import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createApiClient, type ApiClient, type ScreenPlace } from '@prdash/shared';
import { AppFrame } from './AppFrame.js';
import { OpenInHosts, ToastProvider, useLayoutMode } from '../ui/index.js';
import { AboutScreen } from './app/AboutScreen.js';
import { PlaceNoteContext } from './app/PlaceNote.js';
import { SampleBanner } from './app/SampleBanner.js';
import { useSampleMode, type SampleModeOptions } from './app/sample-mode.js';
import { standInPrStatus, type PrStatusSource } from './app/pr-status.js';
import { HAS_BACK, titleOf, type Place } from './app/routes.js';
import { FocusScreen, HealthScreen, QueueScreen, SettingsScreen, type SettingsPlace } from './app/Screens.js';
import { ScreenHeader } from './app/ScreenHeader.js';
import { screenTable, toPlace, type ShellScreen } from './app/screen-table.js';
import { ShortcutHints, Shortcuts } from './app/Shortcuts.js';
import { registerShortcuts, useShortcutRows } from './app/shortcut-table.js';
import { MainNav, TopBar } from './app/TopBar.js';
import { useConfiguredHosts } from './app/useConfiguredHosts.js';
import { usePlaceResolver } from './app/usePlaceResolver.js';
import { useQueueSearch } from './app/useQueueSearch.js';
import { useSampleLinkBlock } from './app/useSampleLinkBlock.js';
import { useShellKeys } from './app/useShellKeys.js';
import { useThemeChoice } from './app/useThemeChoice.js';
import { useRoute } from './app/useRoute.js';
import './app/app.css';

export type { SettingsPlace };

export interface ShellProps {
  /** The typed client of the service's API. Tests pass one that talks to a fake. */
  api?: ApiClient;
  /** What Settings shows beyond the shell's own cards: the app's entry point passes the sections' panels (the shell may not import sections). */
  settingsPanels?: (api: ApiClient, place: SettingsPlace) => ReactNode;
  /** What sits in the top bar beside the tools (the Synced chip): composed in `main.tsx`, because the shell may not import sections. */
  barStatus?: (api: ApiClient) => ReactNode;
  /** A notice above every screen (the sync notice: what is wrong with a source and what to do): composed in `main.tsx`, because the shell may not import sections. `openSettings` is where a credential is reconnected. */
  notice?: (api: ApiClient, actions: { openSettings: () => void }) => ReactNode;
  /** The screens sections register (F02 decision 13), composed in `main.tsx`. A tab without one shows the shell's own screen. */
  screens?: readonly ShellScreen[];
  /**
   * What is known about the pull request a place names, so a link to one that closed or that the user cannot see lands
   * somewhere useful with a note. Defaults to the stand-in over the queue and History reads (F18 T007); tests pass a fake.
   */
  prStatus?: PrStatusSource;
  /** Sample data (F18 story 8): where the tab's choice is kept and the client for sample reads. Defaults to the tab's session storage and `/sample`; tests pass fakes. */
  sample?: SampleModeOptions;
}

/**
 * The app frame (F18): the top navigation, the places and their addresses, the keyboard basics, and the screens
 * behind the navigation. Screens that have no feature yet are empty states that say why and offer a way out.
 */
export function Shell(props: ShellProps) {
  return (
    <ToastProvider>
      <ShellFrame {...props} />
    </ToastProvider>
  );
}

function ShellFrame({ api, settingsPanels, barStatus, notice, screens, prStatus, sample: sampleOptions }: ShellProps) {
  const client = useMemo(() => api ?? createApiClient(), [api]);
  // Data screens read from `sample.dataApi` (the sample client while sample data is on); Settings, About and the bar always read from `client`.
  const sample = useSampleMode(client, sampleOptions);
  const mode = useLayoutMode();
  const table = useMemo(() => screenTable(screens), [screens]);
  const main = useRef<HTMLElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const { place, backTo, moves, go, back } = useRoute(main);
  const status = useMemo(() => prStatus ?? standInPrStatus(sample.dataApi), [prStatus, sample.dataApi]);
  const placeNote = usePlaceResolver(place, go, status);
  // Sample data has its own hosts, so the check against the configured sources is off while it is shown.
  const openInHosts = useConfiguredHosts(client, !sample.on, place.tab);
  const { searchText, setSearchText, searchQueue, typeSearch } = useQueueSearch(place, go);
  const [keysOpen, setKeysOpen] = useState(false);
  // The keys of the registered screen join the table while it is shown.
  const screenKeys = place.tab === 'focus' || place.tab === 'queue' || place.tab === 'history' || place.tab === 'health' ? table.get(place.tab)?.keys : undefined;
  useEffect(() => {
    if (screenKeys === undefined) return undefined;
    return registerShortcuts(screenKeys.map((k) => ({ screen: place.tab, available: true, ...k })));
  }, [screenKeys, place.tab]);
  const [said, setSaid] = useState('');
  const keys = useShortcutRows(place.tab);
  const { theme, chooseTheme } = useThemeChoice();

  useEffect(() => {
    document.title = sample.on ? `Sample data: ${titleOf(place)}` : titleOf(place);
  }, [place, sample.on]);

  useSampleLinkBlock(sample.on);

  // A move to a new screen puts focus at its top, where a keyboard or screen-reader user starts reading.
  useEffect(() => {
    if (moves > 0) title.current?.focus({ preventScroll: true });
  }, [moves]);

  const openKeys = useCallback(() => setKeysOpen(true), []);
  const clearSearchText = useCallback(() => setSearchText(''), [setSearchText]);
  useShellKeys({ place, search, keysOpen, openKeys, say: setSaid, clearSearchText, searchQueue, back });

  const registered = place.tab === 'focus' || place.tab === 'queue' || place.tab === 'history' || place.tab === 'health' ? table.get(place.tab) : undefined;
  const goTo = useCallback((next: Place) => go(next), [go]);
  const screen = { titleRef: title, place, go: goTo, back, backTo };
  return (
    <PlaceNoteContext.Provider value={placeNote}>
    <OpenInHosts hosts={openInHosts}>
    <AppFrame
      mainRef={main}
      topBar={<TopBar mode={mode} place={place} go={goTo} searchText={searchText} onSearchText={typeSearch} searchRef={search} theme={theme} onTheme={chooseTheme} status={barStatus?.(client)} />}
      {...(sample.on
        ? { notice: <SampleBanner onLeave={sample.leave} onConnect={() => { sample.leave(); goTo({ tab: 'settings', params: {} }); }} /> }
        : notice === undefined ? {} : { notice: notice(client, { openSettings: () => goTo({ tab: 'settings', params: {} }) }) })}
      {...(mode === 'narrow' ? { bottomBar: <MainNav place={place} go={goTo} /> } : { footer: <ShortcutHints hints={keys.hints} /> })}
    >
      {registered !== undefined ? (
        <section className={registered.layout === 'panes' ? 'app-screen app-screen--panes' : 'app-screen'}>
          <ScreenHeader title={registered.label} titleRef={title} {...(HAS_BACK.includes(place.tab) ? { backTo, onBack: back } : {})} />
          <registered.component api={sample.dataApi} sample={{ on: sample.on, enter: sample.enter, leave: sample.leave }} place={place} go={(p: ScreenPlace) => go(toPlace(p))} replace={(p: ScreenPlace) => go(toPlace(p), { replace: true })} back={back} backTo={backTo} />
        </section>
      ) : place.tab === 'about' ? (
        <AboutScreen api={client} titleRef={title} backTo={backTo} onBack={back} />
      ) : place.tab === 'settings' ? (
        <SettingsScreen api={client} panels={settingsPanels} {...screen} />
      ) : place.tab === 'health' ? (
        <HealthScreen {...screen} />
      ) : place.tab === 'queue' ? (
        <QueueScreen {...screen} />
      ) : (
        <FocusScreen {...screen} />
      )}
      <Shortcuts open={keysOpen} onClose={() => setKeysOpen(false)} rows={keys.rows} />
      <p className="ui-visually-hidden" aria-live="polite" aria-atomic="true">
        {said}
      </p>
    </AppFrame>
    </OpenInHosts>
    </PlaceNoteContext.Provider>
  );
}
