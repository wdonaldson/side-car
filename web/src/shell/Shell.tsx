import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiError, createApiClient, type ApiClient, type ScreenPlace } from '@prdash/shared';
import { AppFrame } from './AppFrame.js';
<<<<<<< HEAD
import { NoDataProvider, Tag, ToastProvider, useDataState, useLayoutMode, type DataStateLive, type NoDataActionId } from '../ui/index.js';
=======
import { OpenInHosts, SessionContext, Tag, ToastProvider, browserSession, useLayoutMode, useSessionLost, type Session } from '../ui/index.js';
>>>>>>> f18-nodata-1
import { AboutScreen } from './app/AboutScreen.js';
import { clearSelection, currentSelection, topEscLayer, warnSelection } from './app/esc-layers.js';
import { describeTarget, keyAction } from './app/keys.js';
import { PlaceNoteContext } from './app/PlaceNote.js';
import { SampleBanner } from './app/SampleBanner.js';
import { SAMPLE_HOST, useSampleMode, type SampleModeOptions } from './app/sample-mode.js';
import { standInPrStatus, type PrStatusSource } from './app/pr-status.js';
import { HAS_BACK, titleOf, type Place } from './app/routes.js';
import { FocusScreen, HealthScreen, QueueScreen, SettingsScreen, type SettingsPlace } from './app/Screens.js';
import { ScreenHeader } from './app/ScreenHeader.js';
import { SessionLost } from './app/SessionLost.js';
import { screenTable, toPlace, type ShellScreen } from './app/screen-table.js';
import { ShortcutHints, Shortcuts } from './app/Shortcuts.js';
import { registerShortcuts, useShortcutRows } from './app/shortcut-table.js';
import { applyTheme, browserStore, readTheme, writeTheme, type ThemeChoice } from './app/theme.js';
import { MainNav, TopBar } from './app/TopBar.js';
import { useConfiguredHosts } from './app/useConfiguredHosts.js';
import { usePlaceResolver } from './app/usePlaceResolver.js';
import { useRoute } from './app/useRoute.js';
import './app/app.css';

export type { SettingsPlace };

export interface ShellProps {
  /** Whether this page is still signed in (AC-F18-8.14). Default: the page's own, which the live channel also follows. Tests pass their own. */
  session?: Session;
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
  /** The live channel, for the data state a screen's empty message reads (composed in `main.tsx`: the shell may not import sections). Without it the state is read once per screen change. */
  live?: DataStateLive;
  /** Sample data (F18 story 8): where the tab's choice is kept and the client for sample reads. Defaults to the tab's session storage and `/sample`; tests pass fakes. */
  sample?: SampleModeOptions;
}

/**
 * The app frame (F18): the top navigation, the places and their addresses, the keyboard basics, and the screens
 * behind the navigation. Screens that have no feature yet are empty states that say why and offer a way out.
 */
export function Shell(props: ShellProps) {
  const session = props.session ?? browserSession;
  return (
    <SessionContext.Provider value={session}>
      <ToastProvider>
        <ShellFrame {...props} session={session} />
      </ToastProvider>
    </SessionContext.Provider>
  );
}

/** How long typing in the search pauses before the queue lists the matches. */
const SEARCH_DELAY_MS = 200;

<<<<<<< HEAD
function ShellFrame({ api, settingsPanels, barStatus, notice, screens, prStatus, live, sample: sampleOptions }: ShellProps) {
  const client = useMemo(() => api ?? createApiClient(), [api]);
  // Data screens read from `sample.dataApi` (the sample client while sample data is on); Settings, About and the bar always read from `client`.
  const sample = useSampleMode(client, sampleOptions);
  // Why a screen may be empty (F18 story 8): one read of the real data state for the whole shell, never of the sample client.
  const dataState = useDataState(client, live);
=======
function ShellFrame({ api, settingsPanels, barStatus, notice, screens, prStatus, sample: sampleOptions, session = browserSession }: ShellProps) {
  // The first 401 on any call loses the session (AC-F18-8.14): one message at the top, the live channel stops, the panels stay quiet.
  const client = useMemo(() => api ?? createApiClient({ onUnauthorized: session.lose }), [api, session]);
  const signedOut = useSessionLost();
  // Data screens read from `sample.dataApi` (the sample client while sample data is on); Settings, About and the bar always read from `client`.
  const sample = useSampleMode(client, { ...sampleOptions, onUnauthorized: session.lose });
>>>>>>> f18-nodata-1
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
  const [searchText, setSearchText] = useState(place.params['q'] ?? '');
  const [keysOpen, setKeysOpen] = useState(false);
  // The keys of the registered screen join the table while it is shown.
  const screenKeys = place.tab === 'focus' || place.tab === 'queue' || place.tab === 'history' || place.tab === 'health' ? table.get(place.tab)?.keys : undefined;
  useEffect(() => {
    if (screenKeys === undefined) return undefined;
    return registerShortcuts(screenKeys.map((k) => ({ screen: place.tab, available: true, ...k })));
  }, [screenKeys, place.tab]);
  const [said, setSaid] = useState('');
  const keys = useShortcutRows(place.tab);
  const [theme, setTheme] = useState<ThemeChoice>(() => readTheme(browserStore()));

  // The system choice is the page's own default, so it is only written when the user changes it (or has chosen light/dark).
  const themeTouched = useRef(theme !== 'system');
  useEffect(() => {
    if (theme !== 'system') themeTouched.current = true;
    if (themeTouched.current) applyTheme(theme);
  }, [theme]);
  const chooseTheme = useCallback((choice: ThemeChoice) => {
    writeTheme(browserStore(), choice);
    setTheme(choice);
  }, []);

  // The search box shows the search of the place: it follows Back, Forward and a copied link.
  useEffect(() => {
    const q = place.tab === 'queue' ? (place.params['q'] ?? '') : '';
    // Text the user is typing (a trailing space, say) is not overwritten by the same search read back from the address.
    setSearchText((typed) => (typed.trim() === q ? typed : q));
  }, [place]);

  // On the Full queue, typing lists the matches as you go (AC-F02-4.1); on any other screen the search waits for Enter.
  const liveSearch = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(liveSearch.current), []);
  const searchQueue = useCallback(
    (text: string, now: boolean) => {
      clearTimeout(liveSearch.current);
      const q = text.trim();
      const run = (): void => {
        const { sel: _selection, q: _was, ...rest } = place.params;
        void _selection;
        void _was;
        if (q === (place.params['q'] ?? '')) return;
        go({ tab: 'queue', params: q === '' ? rest : { ...rest, q } }, { replace: true });
      };
      if (now) run();
      else liveSearch.current = setTimeout(run, SEARCH_DELAY_MS);
    },
    [place, go],
  );
  const typeSearch = useCallback(
    (text: string) => {
      setSearchText(text);
      if (place.tab === 'queue') searchQueue(text, false);
    },
    [place.tab, searchQueue],
  );

  useEffect(() => {
    document.title = sample.on ? `Sample data: ${titleOf(place)}` : titleOf(place);
  }, [place, sample.on]);

  // Links to a platform in sample data go nowhere (their hosts are made up): they are left as they are on the page and do nothing.
  useEffect(() => {
    if (!sample.on) return undefined;
    const block = (e: MouseEvent): void => {
      const a = (e.target as Element | null)?.closest?.('a[href]');
      if (a === null || a === undefined) return;
      try {
        if (SAMPLE_HOST.test(new URL((a as HTMLAnchorElement).href).hostname)) e.preventDefault();
      } catch {
        // not a URL: nothing to block
      }
    };
    document.addEventListener('click', block, true);
    document.addEventListener('auxclick', block, true);
    return () => {
      document.removeEventListener('click', block, true);
      document.removeEventListener('auxclick', block, true);
    };
  }, [sample.on]);

  // A move to a new screen puts focus at its top, where a keyboard or screen-reader user starts reading.
  useEffect(() => {
    if (moves > 0) title.current?.focus({ preventScroll: true });
  }, [moves]);

  const canGoBack = HAS_BACK.includes(place.tab);
  const onKey = useCallback(
    (e: KeyboardEvent) => {
      const action = keyAction(e, {
        target: describeTarget(e.target),
        layerOpen: keysOpen,
        canGoBack,
        searchHasText: (search.current?.value ?? '') !== '',
        composerOpen: topEscLayer() !== undefined,
        selection: currentSelection(),
      });
      if (action === null) return;
      e.preventDefault();
      if (action === 'layer') topEscLayer()?.onEscape();
      else if (action === 'warn-selection') {
        warnSelection();
        setSaid(`${currentSelection().count} selected. Press Esc again to clear the selection.`);
      } else if (action === 'clear-selection') {
        clearSelection();
        setSaid('Selection cleared.');
      } else if (action === 'focus-search') search.current?.focus();
      else if (action === 'shortcuts') setKeysOpen(true);
      else if (action === 'clear-search') {
        setSearchText('');
        if (place.tab === 'queue') searchQueue('', true);
      }
      else if (action === 'blur') (document.activeElement as HTMLElement | null)?.blur();
      else back();
    },
    [keysOpen, canGoBack, back, place.tab, searchQueue],
  );
  // On the window, after the document: a menu or sheet that handled Esc has already said so (defaultPrevented).
  useEffect(() => {
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onKey]);

  const registered = place.tab === 'focus' || place.tab === 'queue' || place.tab === 'history' || place.tab === 'health' ? table.get(place.tab) : undefined;
  const goTo = useCallback((next: Place) => go(next), [go]);
  const screen = { titleRef: title, place, go: goTo, back, backTo };
  const { retry: rereadDataState } = dataState;
  // What the buttons of an empty screen do (they are the same on every screen, so they are the shell's).
  const act = useCallback(
    (id: NoDataActionId) => {
      if (id === 'open-sources' || id === 'open-credentials') goTo({ tab: 'settings', params: {} });
      else if (id === 'open-queue') goTo({ tab: 'queue', params: {} });
      else if (id === 'try-sample') sample.enter();
      else if (id === 'retry') rereadDataState();
      else if (id === 'sync-now') {
        client.syncNow().then(
          () => setSaid('Syncing now.'),
          (e: unknown) => setSaid(e instanceof ApiError ? e.message : 'The service did not answer.'),
        );
      }
    },
    [goTo, sample, rereadDataState, client],
  );
  const noData = useMemo(() => ({ read: dataState.read, sample: sample.on, canSample: !sample.on, act }), [dataState.read, sample.on, act]);
  return (
    <PlaceNoteContext.Provider value={placeNote}>
<<<<<<< HEAD
    <NoDataProvider value={noData}>
=======
    <OpenInHosts hosts={openInHosts}>
>>>>>>> f18-nodata-1
    <AppFrame
      mainRef={main}
      topBar={<TopBar mode={mode} place={place} go={goTo} searchText={searchText} onSearchText={typeSearch} searchRef={search} theme={theme} onTheme={chooseTheme} status={sample.on ? <Tag tone="warning" icon="info">Sample data</Tag> : barStatus?.(client)} />}
      {...(signedOut
        ? { notice: <SessionLost /> }
        : sample.on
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
<<<<<<< HEAD
    </NoDataProvider>
=======
    </OpenInHosts>
>>>>>>> f18-nodata-1
    </PlaceNoteContext.Provider>
  );
}
