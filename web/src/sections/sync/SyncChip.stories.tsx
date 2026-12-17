import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import type { ReactElement } from 'react';
import type { LiveSubscribe } from './live.js';
import { CHIP_NOW, FAILED, PARTIAL, fakeSync, status } from './chip-fixtures.js';
import { SyncChip } from './SyncChip.js';

const quiet: LiveSubscribe = () => () => undefined;
const withBar = (Story: () => ReactElement) => (
  <div style={{ display: 'flex', justifyContent: 'flex-end', padding: 'var(--space-2)', background: 'var(--bar-bg)', color: 'var(--bar-fg)' }}>
    <Story />
  </div>
);

const meta = {
  title: 'Sync/Synced chip',
  component: SyncChip,
  decorators: [withBar],
  parameters: { layout: 'fullscreen', docs: { description: { component: 'The Synced chip in the top bar: the time since the last good sync, or what is wrong, and a click runs a poll now. Fictional data.' } } },
  args: { api: fakeSync([status('synced')]).api, live: quiet, now: () => CHIP_NOW, refreshMs: 60_000 },
} satisfies Meta<typeof SyncChip>;
export default meta;
type Story = StoryObj<typeof meta>;

const sees = (state: string, text: RegExp): NonNullable<Story['play']> => async ({ canvasElement }) => {
  const chip = await within(canvasElement).findByRole('button', { name: /sync/i });
  await waitFor(() => expect(chip).toHaveAttribute('data-state', state));
  await expect(chip).toHaveTextContent(text);
};

export const Synced: Story = { play: sees('synced', /Synced 4 minutes ago/) };
export const Syncing: Story = { args: { api: fakeSync([status('syncing')]).api }, play: sees('syncing', /Syncing/) };
export const Partial: Story = { args: { api: fakeSync([PARTIAL]).api }, play: sees('partial', /Partial sync, retrying at/) };
export const Stale: Story = { args: { api: fakeSync([status('stale')]).api }, play: sees('stale', /Stale: synced 40 minutes ago/) };
export const StaleOffline: Story = { args: { api: fakeSync([status('stale', { reason: 'platform unreachable' })]).api }, play: sees('stale', /Stale: synced 40 minutes ago/) };
export const Failed: Story = { args: { api: fakeSync([FAILED]).api }, play: sees('failed', /Sync failed/) };
export const NotYet: Story = { args: { api: fakeSync([status('never')]).api }, play: sees('never', /Not synced yet/) };

export const WorstSourceWins: Story = {
  args: { api: fakeSync([status('synced'), { ...FAILED, sourceId: 'ado:dev.azure.com/contoso', displayName: 'contoso' }]).api },
  play: sees('failed', /Sync failed/),
};

export const SyncNow: Story = {
  args: { api: fakeSync([status('synced')], { onNow: (set) => set([status('syncing')]) }).api, watchMs: 50 },
  play: async ({ canvasElement }) => {
    const chip = await within(canvasElement).findByRole('button', { name: /sync/i });
    await userEvent.click(chip);
    await waitFor(() => expect(chip).toHaveAttribute('data-state', 'syncing'));
  },
};
