import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, within } from 'storybook/test';
import { ApiError } from '@prdash/shared';
import { QueuePanel } from './QueuePanel.js';
import { fakeQueueSettingsApi } from './queue-fixtures.js';

const meta = {
  title: 'Ranking/Queue settings',
  component: QueuePanel,
  parameters: { layout: 'padded', docs: { description: { component: 'Settings → Queue: the switch "Show draft PRs", off by default. A draft is between its author and their CI, so it asks nothing of the team yet.' } } },
  args: { api: fakeQueueSettingsApi() },
} satisfies Meta<typeof QueuePanel>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Off: Story = {
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('switch', { name: 'Show draft PRs' })).toHaveAttribute('aria-checked', 'false');
  },
};

export const On: Story = {
  args: { api: fakeQueueSettingsApi({ showDrafts: true }) },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('switch', { name: 'Show draft PRs' })).toHaveAttribute('aria-checked', 'true');
  },
};

export const TurningOn: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(await c.findByRole('switch', { name: 'Show draft PRs' }));
    await expect(await c.findByText('Draft PRs are now listed in the queue.')).toBeInTheDocument();
  },
};

export const SaveFailed: Story = {
  args: { api: fakeQueueSettingsApi({ failSave: new ApiError(500, 'internal', 'The service could not save the setting.') }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(await c.findByRole('switch', { name: 'Show draft PRs' }));
    await expect(await c.findByRole('alert')).toHaveTextContent('could not save');
  },
};

export const CannotLoad: Story = {
  args: { api: fakeQueueSettingsApi({ failLoad: new ApiError(503, 'unavailable', 'The service is not ready.') }) },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Could not load the queue settings')).toBeInTheDocument();
  },
};
