import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { SyncNotice } from './SyncNotice.js';

const retry = fn();
const reconnect = fn();

const meta = {
  title: 'UI/SyncNotice',
  component: SyncNotice,
  args: { kind: 'syncing', source: 'GitHub (contoso)' },
  beforeEach: () => {
    retry.mockClear();
    reconnect.mockClear();
  },
  decorators: [
    (Story) => (
      <div style={{ padding: 'var(--space-3)', maxInlineSize: '48rem' }}>
        <Story />
        <p>Cached pull requests stay readable below the notice.</p>
      </div>
    ),
  ],
} satisfies Meta<typeof SyncNotice>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Syncing: Story = {
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole('status')).toHaveTextContent('Syncing GitHub (contoso)');
  },
};

export const Failed: Story = {
  args: { kind: 'failed', source: 'Azure DevOps (acme)', onRetry: retry },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getByRole('alert')).toHaveTextContent('Could not sync Azure DevOps (acme)');
    await userEvent.click(c.getByRole('button', { name: 'Try again' }));
    await expect(retry).toHaveBeenCalledTimes(1);
  },
};

export const RateLimited: Story = { args: { kind: 'rate-limited', retryIn: 'in 8 minutes' } };

export const ExpiredCredential: Story = {
  args: { kind: 'expired', onReconnect: reconnect },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(c.getByRole('button', { name: 'Reconnect' }));
    await expect(reconnect).toHaveBeenCalledTimes(1);
  },
};

export const Offline: Story = { args: { kind: 'offline', cachedAgo: '14 minutes ago', onRetry: retry } };

export const PartiallySynced: Story = { args: { kind: 'partial', missing: '3 repositories of Azure DevOps (acme)', onRetry: retry } };
