import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createApiClient, type ApiClient, type ScreenPlace } from '@prdash/shared';
import { AppFrame } from './AppFrame.js';
import { Tag, browserSession, useLayoutMode, useSessionLost, type DataStateLive, type Session } from '../ui/index.js';
import { AboutScreen } from './app/AboutScreen.js';
import { SHELL_EXTENSIONS } from './app/ext/index.js';
import type { ShellExtension, ShellState } from './app/ext/types.js';
import { useSampleMode, type SampleModeOptions } from './app/sample-mode.js';
import { standInPrStatus, type PrStatusSource } from './app/pr-status.js';
import { HAS_BACK, titleOf, type Place } from './app/routes.js';
import { FocusScreen, HealthScreen, QueueScreen, SettingsScreen, type SettingsPlace } from './app/Screens.js';
import { ScreenHeader } from './app/ScreenHeader.js';
import { screenTable, toPlace, type ShellScreen } from './app/screen-table.js';
import { ShortcutHints, Shortcuts } from './app/Shortcuts.js';
import { registerShortcuts, useShortcutRows } from './app/shortcut-table.js';
import { MainNav, TopBar } from './app/TopBar.js';
import { useQueueSearch } from './app/useQueueSearch.js';
import { useSampleLinkBlock } from './app/useSampleLinkBlock.js';
import { useShellKeys } from './app/useShellKeys.js';
import { useThemeChoice } from './app/useThemeChoice.js';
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
  return providedBy(session, <ShellFrame {...props} session={session} />);
}

/** The extensions by `order`: the lowest is outermost for providers and wrappers, and first for notices. */
const EXTENSIONS: readonly ShellExtension[] = [...SHELL_EXTENSIONS].sort((a, b) => a.order - b.order);

function providedBy(session: Session, frame: ReactNode): ReactNode {
  return EXTENSIONS.reduceRight<ReactNode>((inner, ext) => {
    const Provide = ext.provide;
    return Provide === undefined ? inner : <Provide session={session}>{inner}</Provide>;
  }, frame);
}

function wrappedBy(shell: ShellState, frame: ReactNode): ReactNode {
  return EXTENSIONS.reduceRight<ReactNode>((inner, ext) => {
    const Wrap = ext.wrap;
    return Wrap === undefined ? inner : <Wrap shell={shell}>{inner}</Wrap>;
  }, frame);
}

/** The notice above every screen: the first extension with one to show, in `order`. */
function noticeOf(shell: ShellState): ReactNode | undefined {
  for (const ext of EXTENSIONS) {
    const notice = ext.notice?.(shell);
    if (notice !== undefined) return notice;
  }
  return undefined;
}

function ShellFrame({ api, settingsPanels, barStatus, notice, screens, prStatus, live, sample: sampleOptions, session = browserSession }: ShellProps) {
  // The first 401 on any call loses the session (AC-F18-8.14): one message at the top, the live channel stops, the panels stay quiet.
  const client = useMemo(() => api ?? createApiClient({ onUnauthorized: session.lose }), [api, session]);
  const signedOut = useSessionLost();
  // Data screens read from `sample.dataApi` (the sample client while sample data is on); Settings, About and the bar always read from `client`.
  const sample = useSampleMode(client, { ...sampleOptions, onUnauthorized: session.lose });
  const mode = useLayoutMode();
  const table = useMemo(() => screenTable(screens), [screens]);
  const main = useRef<HTMLElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const { place, backTo, moves, go, back } = useRoute(main);
  const status = useMemo(() => prStatus ?? standInPrStatus(sample.dataApi), [prStatus, sample.dataApi]);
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
  const shell: ShellState = {
    client,
    place,
    go,
    sample,
    status,
    signedOut,
    live,
    say: setSaid,
    appNotice: notice === undefined ? undefined : () => notice(client, { openSettings: () => goTo({ tab: 'settings', params: {} }) }),
    openSettings: () => goTo({ tab: 'settings', params: {} }),
  };
  const shownNotice = noticeOf(shell);
  return wrappedBy(
    shell,
    <AppFrame
      mainRef={main}
      topBar={<TopBar mode={mode} place={place} go={goTo} searchText={searchText} onSearchText={typeSearch} searchRef={search} theme={theme} onTheme={chooseTheme} status={sample.on ? <Tag tone="warning" icon="info">Sample data</Tag> : barStatus?.(client)} />}
      {...(shownNotice === undefined ? {} : { notice: shownNotice })}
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
    </AppFrame>,
  );
}
