import { ActionColumn } from '../sections/actions/index.js';
import { QueuePanel, createQueueScreen } from '../sections/ranking/index.js';
import type { WebContribution } from './context.js';

export const rankingWeb: WebContribution = {
  screens: [createQueueScreen({ actions: (item) => <ActionColumn author={item.author} /> })],
  settingsPanels: [{ order: 30, render: (api) => <QueuePanel api={api} /> }],
};
