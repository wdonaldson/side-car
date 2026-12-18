// Public surface of the web side of `ranking`: the Full queue screen the shell mounts on the Full queue tab (F02 T011).
// Nothing else here is imported from outside.
import type { QueueItem, ScreenProps, ScreenRegistration } from '@prdash/shared';
import { createElement, type ComponentType, type ReactNode } from 'react';
import { screenKeys } from './queue-keys.js';
import { QueueScreen } from './QueueScreen.js';
import { browserLive } from '../sync/index.js';

export { QueueScreen } from './QueueScreen.js';
export { QueuePanel } from './QueuePanel.js';
export type { QueuePanelApi } from './QueuePanel.js';

/** What the composition root puts into the queue's details column: the section that owns the action buttons is not one `ranking` depends on. */
export interface QueueSlots {
  /** The action buttons of the shown PR (F05 T010). */
  actions?: (item: QueueItem) => ReactNode;
}

/** The registration the composition root hands the shell. The label is the name the navigation already uses. */
export function createQueueScreen(slots: QueueSlots = {}): ScreenRegistration<ComponentType<ScreenProps>> {
  return {
    tab: 'queue',
    label: 'Full queue',
    component: (props: ScreenProps) => createElement(QueueScreen, { ...props, live: browserLive, ...(slots.actions === undefined ? {} : { actions: slots.actions }) }),
    layout: 'panes',
    keys: screenKeys(),
  };
}
