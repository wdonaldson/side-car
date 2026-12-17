import type { ComponentType } from 'react';
import type { ScreenPlace, ScreenProps, ScreenRegistration, ScreenTab } from '@prdash/shared';
import { FOCUS, TABS, TAB_LABEL, type Place } from './routes.js';

/** A section's screen as the shell holds it. */
export type ShellScreen = ScreenRegistration<ComponentType<ScreenProps>>;

/** The tabs a section may take: the ones with a home screen. Settings and About are the shell's own. */
const REGISTRABLE: readonly ScreenTab[] = ['focus', 'queue', 'history', 'health'];

/**
 * The table of sections' screens, by tab. A mistake here is a programming error found at start-up, not a state to
 * show a user, so it throws: two screens for one tab, a tab the shell owns, or a label that differs from the name the
 * navigation already uses (the same thing must have one name everywhere).
 */
export function screenTable(list: readonly ShellScreen[] | undefined): ReadonlyMap<ScreenTab, ShellScreen> {
  const table = new Map<ScreenTab, ShellScreen>();
  for (const screen of list ?? []) {
    if (!REGISTRABLE.includes(screen.tab)) throw new Error(`A section cannot register a screen for the tab "${String(screen.tab)}": the shell owns it.`);
    if (table.has(screen.tab)) throw new Error(`The tab "${screen.tab}" has a screen registered twice.`);
    if (screen.label !== TAB_LABEL[screen.tab]) throw new Error(`The screen for "${screen.tab}" is labelled "${screen.label}"; the navigation calls it "${TAB_LABEL[screen.tab]}".`);
    table.set(screen.tab, screen);
  }
  return table;
}

/** A place from a section, as the shell's: an unknown tab opens Focus, as an unknown address does. */
export function toPlace(place: ScreenPlace): Place {
  return (TABS as readonly string[]).includes(place.tab) ? { tab: place.tab as Place['tab'], params: place.params } : FOCUS;
}
