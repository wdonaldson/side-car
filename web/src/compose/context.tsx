import { Fragment, type ReactNode } from 'react';
import type { ApiClient } from '@prdash/shared';
import type { ShellProps, SettingsPlace } from '../shell/Shell.js';
import type { ShellScreen } from '../shell/app/screen-table.js';

/** One panel of Settings: sections' panels follow each other by `order` (numbers with gaps, so a new one goes between two without renumbering). */
export interface SettingsPanelPart {
  order: number;
  render: (api: ApiClient, place: SettingsPlace) => ReactNode;
}

/**
 * What one section gives the app the shell shows (F02 decision 13, ADR-0025): its screens, its Settings panels, what sits in the top bar, and a
 * notice above every screen. The composition root (`main.tsx`) merges every contribution; the shell may not import sections, so each part is
 * handed to it as props.
 */
export interface WebContribution {
  screens?: readonly ShellScreen[];
  settingsPanels?: readonly SettingsPanelPart[];
  barStatus?: (api: ApiClient) => ReactNode;
  notice?: (api: ApiClient, actions: { openSettings: () => void }) => ReactNode;
  /** The live channel, for what the shell reads once for every screen (the data state): the sync section owns it. */
  live?: ShellProps['live'];
}

/** The shell's props from every contribution: screens joined, Settings panels in `order`, the bar status and the notice rendered one after another. */
export function composeShell(contributions: readonly WebContribution[]): Pick<ShellProps, 'screens' | 'settingsPanels' | 'barStatus' | 'notice'> & Pick<ShellProps, 'live'> {
  const screens = contributions.flatMap((c) => c.screens ?? []);
  const panels = contributions.flatMap((c) => c.settingsPanels ?? []).sort((a, b) => a.order - b.order);
  const bars = contributions.flatMap((c) => (c.barStatus === undefined ? [] : [c.barStatus]));
  const notices = contributions.flatMap((c) => (c.notice === undefined ? [] : [c.notice]));
  const live = contributions.find((c) => c.live !== undefined)?.live;
  return {
    ...(live === undefined ? {} : { live }),
    screens,
    settingsPanels: (api, place) => (
      <>
        {panels.map((panel) => (
          <Fragment key={panel.order}>{panel.render(api, place)}</Fragment>
        ))}
      </>
    ),
    barStatus: (api) => (
      <>
        {bars.map((bar, i) => (
          <Fragment key={i}>{bar(api)}</Fragment>
        ))}
      </>
    ),
    notice: (api, actions) => (
      <>
        {notices.map((notice, i) => (
          <Fragment key={i}>{notice(api, actions)}</Fragment>
        ))}
      </>
    ),
  };
}
