import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import type { DataStateSource } from '@prdash/shared';
import { NoData } from './NoData.js';
import type { DataStateRead } from './no-data.js';

const NOW = Date.UTC(2026, 11, 16, 14, 0);
const onAction = fn();
const contoso: DataStateSource = { sourceId: 'gh:contoso', displayName: 'Contoso', state: 'synced', credential: 'ok' };
const ready = (phase: 'no-source' | 'first-sync' | 'problem' | 'ready', sources: DataStateSource[], openPrs: number | null): DataStateRead => ({ state: 'ready', data: { phase, sources, openPrs } });

const meta = {
  title: 'UI/NoData',
  component: NoData,
  args: { view: 'queue', now: () => NOW, onAction },
  beforeEach: () => {
    onAction.mockClear();
  },
  decorators: [
    (Story) => (
      <div style={{ padding: 'var(--space-3)', maxInlineSize: '40rem' }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof NoData>;
export default meta;
type Story = StoryObj<typeof meta>;

/** No source: Settings first, sample data beside it (the shell sets `canSample`). */
export const NoSource: Story = {
  args: { read: ready('no-source', [], null), canSample: true },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getByText('No source yet')).toBeVisible();
    await userEvent.click(c.getByRole('button', { name: 'Try with sample data' }));
    await expect(onAction).toHaveBeenCalledWith('try-sample');
  },
};

/** The first sync is reading: it names the source and has nothing to click. */
export const FirstSync: Story = {
  args: { read: ready('first-sync', [{ ...contoso, state: 'syncing', credential: 'unknown' }], null) },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText('Reading your pull requests from Contoso')).toBeVisible();
    await expect(within(canvasElement).queryByRole('button')).toBeNull();
  },
};

export const CredentialRefused: Story = {
  args: { read: ready('problem', [{ ...contoso, state: 'failed', credential: 'refused', reason: 'credential rejected' }], null) },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Open Credentials' }));
    await expect(onAction).toHaveBeenCalledWith('open-credentials');
  },
};

export const CredentialMissing: Story = { args: { read: ready('problem', [{ ...contoso, state: 'failed', credential: 'missing' }], null) } };

export const SourceFailed: Story = { args: { read: ready('problem', [{ ...contoso, state: 'failed', reason: 'platform unreachable' }], null) } };

export const RateLimited: Story = { args: { read: ready('problem', [{ ...contoso, state: 'partial', reason: 'rate-limited', resumeAt: NOW + 5 * 60_000 }], null) } };

export const Filtered: Story = {
  args: { read: ready('ready', [contoso], 6), facts: { total: 6, filteredOut: 6, filters: 'Source: GitHub' } },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Clear filters' }));
    await expect(onAction).toHaveBeenCalledWith('clear-filters');
  },
};

export const NothingWaiting: Story = { args: { view: 'focus', read: ready('ready', [contoso], 4), facts: { openInSources: 4 } } };

export const Planned: Story = { args: { view: 'focus', read: ready('ready', [contoso], 4), facts: { planned: true } } };

export const NotEnoughHistory: Story = { args: { view: 'health', read: ready('ready', [contoso], 4), facts: { historyDays: 1, neededDays: 14 } } };

export const InSampleData: Story = { args: { view: 'focus', sample: true, read: ready('no-source', [], null) } };

export const Loading: Story = { args: { read: { state: 'loading' } } };

export const ReadFailed: Story = {
  args: { read: { state: 'failed', message: 'The service did not answer.' } },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Try again' }));
    await expect(onAction).toHaveBeenCalledWith('retry');
  },
};
