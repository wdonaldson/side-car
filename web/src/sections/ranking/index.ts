// Public surface of the web side of `ranking`: the Full queue screen the shell mounts on the Full queue tab (F02 T011).
// Nothing else here is imported from outside.
import type { ScreenRegistration } from '@prdash/shared';
import type { ComponentType } from 'react';
import type { ScreenProps } from '@prdash/shared';
import { QueueScreen } from './QueueScreen.js';

export { QueueScreen } from './QueueScreen.js';

/** The registration the composition root hands the shell. The label is the name the navigation already uses. */
export const queueScreen: ScreenRegistration<ComponentType<ScreenProps>> = {
  tab: 'queue',
  label: 'Full queue',
  component: QueueScreen,
  layout: 'panes',
  keys: [
    { keys: 'n', label: 'Next PR', hint: true },
    { keys: 'j / k', label: 'Next and previous card' },
  ],
};
