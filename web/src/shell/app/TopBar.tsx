import { useId, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { IconButton } from '../Button.js';
import { Menu } from '../Menu.js';
import type { LayoutMode } from '../layout-mode.js';
import { formatPlace, MAIN_TABS, TAB_LABEL, type Place, type Tab } from './routes.js';
import { THEME_CHOICES, THEME_LABEL, type ThemeChoice } from './theme.js';

export interface TopBarProps {
  mode: LayoutMode;
  place: Place;
  go: (place: Place) => void;
  searchText: string;
  onSearchText: (text: string) => void;
  searchRef: RefObject<HTMLInputElement | null>;
  theme: ThemeChoice;
  onTheme: (choice: ThemeChoice) => void;
  /** A status in the bar, before the tools (the Synced chip). */
  status?: ReactNode;
}

/** A link that moves inside the app by history push; a modified click (new tab, new window) is left to the browser. */
function NavLink({ tab, current, go, className }: { tab: Tab; current: Tab; go: (p: Place) => void; className: string }) {
  const place: Place = { tab, params: {} };
  const click = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    go(place);
  };
  return (
    <a className={className} href={formatPlace(place)} aria-current={tab === current ? 'page' : undefined} onClick={click}>
      {TAB_LABEL[tab]}
    </a>
  );
}

/** The main places: Focus, Full queue, Team health. On a phone they sit in a bar at the bottom of the screen. */
export function MainNav({ place, go }: Pick<TopBarProps, 'place' | 'go'>) {
  return (
    <nav className="app-nav" aria-label="Main">
      {MAIN_TABS.map((tab) => (
        <NavLink key={tab} tab={tab} current={place.tab} go={go} className="app-nav__link" />
      ))}
    </nav>
  );
}

export function TopBar({ mode, place, go, searchText, onSearchText, searchRef, theme, onTheme, status }: TopBarProps) {
  const searchId = useId();
  const narrow = mode === 'narrow';
  const search = (
    <form
      className="app-search"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        const q = searchText.trim();
        go({ tab: 'queue', params: q === '' ? {} : { q } });
      }}
    >
      <label className="ui-visually-hidden" htmlFor={searchId}>
        Search pull requests
      </label>
      <input
        id={searchId}
        ref={searchRef}
        data-app-search=""
        type="search"
        value={searchText}
        placeholder="Search PRs (press /)"
        autoComplete="off"
        onChange={(e) => onSearchText(e.target.value)}
      />
    </form>
  );
  const tools = (
    <div className="app-tools">
      {status}
      <Menu
        label="Theme"
        trigger={(p) => <IconButton {...p} className="app-bar-btn" icon="theme" label={`Theme: ${THEME_LABEL[theme]}`} />}
        items={THEME_CHOICES.map((choice) => ({
          id: choice,
          label: choice === theme ? `${THEME_LABEL[choice]} (current)` : THEME_LABEL[choice],
          ...(choice === theme ? { icon: 'check' as const } : {}),
          onSelect: () => onTheme(choice),
        }))}
      />
      <IconButton className="app-bar-btn" icon="info" label="About" aria-current={place.tab === 'about' ? 'page' : undefined} onClick={() => go({ tab: 'about', params: {} })} />
      <IconButton className="app-bar-btn" icon="settings" label="Settings" aria-current={place.tab === 'settings' ? 'page' : undefined} onClick={() => go({ tab: 'settings', params: {} })} />
    </div>
  );
  const brand = (
    <a
      className="app-brand"
      href={formatPlace({ tab: 'focus', params: {} })}
      onClick={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        go({ tab: 'focus', params: {} });
      }}
    >
      PR Review Dash
    </a>
  );
  // Reading order is the visual order: the phone puts the tools beside the name and the search on its own row.
  return narrow ? (
    <>
      {brand}
      {tools}
      {search}
    </>
  ) : (
    <>
      {brand}
      <MainNav place={place} go={go} />
      {search}
      {tools}
    </>
  );
}
