/**
 * The app's places and their addresses (AC-F18-4.1). A place is a tab and some parameters; its address is the URL
 * hash, in the deep-link vocabulary of docs/learn/README.md (`#tab=queue&q=billing`). Anything unknown opens Focus.
 */
export const TABS = ['focus', 'queue', 'history', 'health', 'settings', 'about'] as const;
export type Tab = (typeof TABS)[number];

export interface Place {
  readonly tab: Tab;
  /** Everything after `tab` in the address, in order (`q`, `scope`, `stab`, ...). */
  readonly params: Readonly<Record<string, string>>;
}

export const FOCUS: Place = { tab: 'focus', params: {} };

export const TAB_LABEL: Readonly<Record<Tab, string>> = {
  focus: 'Focus',
  queue: 'Full queue',
  history: 'History',
  health: 'Team health',
  settings: 'Settings',
  about: 'About',
};

/** The tabs in the main navigation, in order. Settings and About are reached from the bar's own buttons. */
export const MAIN_TABS: readonly Tab[] = ['focus', 'queue', 'history', 'health'];

/** Screens that are not a home of their own: they show "← Back to <place>" in the header. */
export const HAS_BACK: readonly Tab[] = ['health', 'settings', 'about'];

const isTab = (v: string | null): v is Tab => v !== null && (TABS as readonly string[]).includes(v);

export function parsePlace(hash: string): Place {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  const query = new URLSearchParams(raw);
  const tab = query.get('tab');
  if (!isTab(tab)) return FOCUS;
  const params: Record<string, string> = {};
  for (const [k, v] of query) if (k !== 'tab' && v !== '') params[k] = v;
  return { tab, params };
}

export function formatPlace(place: Place): string {
  const query = new URLSearchParams({ tab: place.tab });
  for (const [k, v] of Object.entries(place.params)) if (v !== '') query.set(k, v);
  return `#${query.toString()}`;
}

export const placeLabel = (place: Place): string => TAB_LABEL[place.tab];

export const samePlace = (a: Place, b: Place): boolean => formatPlace(a) === formatPlace(b);

/** The page title: the focus screen is the app's own name; the others name themselves first. */
export const titleOf = (place: Place): string => (place.tab === 'focus' ? 'PR Review Dash' : `${TAB_LABEL[place.tab]} · PR Review Dash`);
