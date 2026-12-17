import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, within } from 'storybook/test';
import type { LiveSubscribe } from './live.js';
import { CHIP_NOW, FAILED, fakeSync, status } from './chip-fixtures.js';
import { SyncBanner } from './SyncBanner.js';

const quiet: LiveSubscribe = () => () => undefined;

const meta = {
  title: 'Sync/Sync notice',
  component: SyncBanner,
  parameters: { layout: 'padded', docs: { description: { component: 'The notice above every list and panel: what is wrong with a source and what to do. It says nothing while all is well, and sits beside the list so the cache stays readable. Fictional data.' } } },
  args: { api: fakeSync([FAILED]).api, live: quiet, now: () => CHIP_NOW, refreshMs: 60_000, online: true },
} satisfies Meta<typeof SyncBanner>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Failed: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await c.findByText('Could not sync github.com')).toBeInTheDocument();
    await expect(c.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  },
};

export const Expired: Story = {
  args: { api: fakeSync([status('failed', { reason: 'credential rejected' })]).api, onReconnect: () => undefined },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await c.findByText('Your github.com sign-in has expired')).toBeInTheDocument();
    await userEvent.click(c.getByRole('button', { name: 'Reconnect' }));
  },
};

export const RateLimited: Story = {
  args: { api: fakeSync([status('partial', { reason: 'rate-limited', resumeAt: CHIP_NOW + 8 * 60_000 })]).api },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText(/Syncing resumes in 8 minutes/)).toBeInTheDocument();
  },
};

export const Partial: Story = {
  args: { api: fakeSync([status('partial', { reason: 'stopped' })]).api },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Partly synced')).toBeInTheDocument();
  },
};

export const FirstSync: Story = {
  args: { api: fakeSync([status('syncing', { lastGoodSyncAt: null, staleAgeMs: null })]).api },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Syncing github.com')).toBeInTheDocument();
  },
};

export const Offline: Story = {
  args: { online: false },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('You are offline')).toBeInTheDocument();
  },
};

export const AllWell: Story = {
  args: { api: fakeSync([status('synced')]).api },
  play: async ({ canvasElement }) => {
    await new Promise((r) => setTimeout(r, 50));
    await expect(within(canvasElement).queryByRole('alert')).toBeNull();
    await expect(canvasElement.querySelector('.ui-notice')).toBeNull();
  },
};
