// Public surface of the web side of `ranking`: the Full queue screen the shell mounts on the Full queue tab (F02 T011).
// Nothing else here is imported from outside.
import type { ScreenRegistration } from '@prdash/shared';
import { createElement, type ComponentType } from 'react';
import type { ScreenProps } from '@prdash/shared';
import { screenKeys } from './queue-keys.js';
import { QueueScreen } from './QueueScreen.js';
import { browserLive } from '../sync/index.js';

export { QueueScreen } from './QueueScreen.js';
export { QueuePanel } from './QueuePanel.js';
export type { QueuePanelApi } from './QueuePanel.js';

/** The registration the composition root hands the shell. The label is the name the navigation already uses. */
export const queueScreen: ScreenRegistration<ComponentType<ScreenProps>> = {
  tab: 'queue',
  label: 'Full queue',
  component: (props: ScreenProps) => createElement(QueueScreen, { ...props, live: browserLive }),
  layout: 'panes',
  keys: screenKeys(),
};
