import type { ApiClient } from './client.js';

/**
 * The seam between the shell and the sections' screens (F02 decision 13, FR-016). A section builds its screen in
 * `web/src/sections/<section>` and exports a `ScreenRegistration`; the composition root (`web/src/main.tsx`) hands the
 * list to the shell, which gives the screen its header, its Back link and its address. A web section may import only
 * `@prdash/shared`, so these types live here; they carry no logic.
 */

/** The tabs a section's screen can take. Settings and About belong to the shell (a section adds a Settings panel instead). */
export type ScreenTab = 'focus' | 'queue' | 'history' | 'health';

/** Where the user is: a tab and the parameters of its address (`q`, filters, a selection). */
export interface ScreenPlace {
  readonly tab: string;
  readonly params: Readonly<Record<string, string>>;
}

/** Sample data (F18 story 8): whether the screen is showing made-up pull requests, and the way in and out. `api` is already the sample client while it is on. */
export interface SampleControl {
  readonly on: boolean;
  /** "Try with sample data" (only offered when no source is connected). */
  readonly enter: () => void;
  readonly leave: () => void;
}

/** What the shell gives a section's screen. It renders below the header the shell draws. */
export interface ScreenProps {
  /** The client the screen reads its data from: the sample client while sample data is on, never mixed with the real one. Settings never gets the sample client. */
  readonly api: ApiClient;
  readonly sample?: SampleControl;
  readonly place: ScreenPlace;
  /** Go to a place: a new history entry. Filters and a selection live in the address, so the screen goes to its own place to change them. */
  readonly go: (place: ScreenPlace) => void;
  /** `replace: true` changes the address without a new history entry (typing in a filter). */
  readonly replace: (place: ScreenPlace) => void;
  /**
   * "← Back": the previous entry when the user came from inside the app. A screen that pushes an entry to open a detail
   * (a phone) closes it with this, so the browser's history does not grow with every open and close.
   */
  readonly back?: () => void;
  /** The name of the place `back` returns to (its tab's label), or null when the user did not come from inside the app. */
  readonly backTo?: string | null;
}

/**
 * Why Approve, Request changes, Snooze and the rest of the action column do nothing in v0.1 (F05 FR-012, owner decision D3): one
 * sentence, shown on each control, in its tooltip and accessible description, and beside its key in the footer and the `?` sheet.
 */
export const ACTIONS_ARRIVE_WITH = 'arrives with reviewing (v0.2)';

/** One key a screen answers to: listed in the `?` sheet, and in the footer hints when `hint` is set. */
export interface ScreenKey {
  readonly keys: string;
  readonly label: string;
  readonly hint?: boolean;
  /** Why the key does nothing yet ("arrives with reviewing"). The key is still listed, shown disabled with this reason. */
  readonly disabled?: string;
}

/**
 * A section's screen. `component` is a React component taking `ScreenProps` (typed `unknown` here so that shared stays
 * free of React; the shell narrows it). `label` must be the name the navigation already uses for the tab.
 */
export interface ScreenRegistration<C = unknown> {
  readonly tab: ScreenTab;
  readonly label: string;
  readonly component: C;
  readonly keys?: readonly ScreenKey[];
  /**
   * How the screen sits below its header. `page` (the default) is a centred column that scrolls with the page. `panes`
   * is for a screen of side-by-side panes (views, list, details): it takes the full width and the height that is left,
   * and each pane scrolls by itself, so the screen draws no scrollbar of its own.
   */
  readonly layout?: 'page' | 'panes';
}
