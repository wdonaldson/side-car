// Public surface of the web side of `activity`: the History screen the shell mounts on the History tab (F02 US7, T038).
// Nothing else here is imported from outside.
import type { ScreenProps, ScreenRegistration } from '@prdash/shared';
import type { ComponentType } from 'react';
import { HistoryScreen } from './HistoryScreen.js';

export { HistoryScreen } from './HistoryScreen.js';

/** The registration the composition root hands the shell. The label is the name the navigation already uses. */
export const historyScreen: ScreenRegistration<ComponentType<ScreenProps>> = {
  tab: 'history',
  label: 'History',
  component: HistoryScreen,
  layout: 'panes',
};
