import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { fakeHistoryApi, NOW } from './history-fixtures.js';
import { HistoryHarness as App } from './history-harness.js';

/**
 * Each story starts at an address, the way a bookmark or a link would, on the day the fixtures are dated (`NOW`). The screen says "Closed 3 days
 * ago" from the clock, so with the real one the snapshots changed every midnight and went red on main; the clock is pinned for the story and
 * given back after it.
 */
const at = (hash: string) => () => {
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${hash}`);
  const real = Date.now;
  Date.now = () => NOW;
  return () => {
    Date.now = real;
  };
};

const meta = {
  title: 'Screens/History',
  component: App,
  parameters: { layout: 'fullscreen', docs: { description: { component: 'Closed PRs the user took part in: filters, title search, and a read-only detail. Fictional data.' } } },
  args: { api: fakeHistoryApi() },
} satisfies Meta<typeof App>;
export default meta;
type Story = StoryObj<typeof meta>;

const list = (c: ReturnType<typeof within>) => c.findByRole('listbox', { name: 'Closed pull requests' });

export const Wide: Story = {
  tags: ['snapshot'],
  beforeEach: at('#tab=history'),
  parameters: { layoutMode: 'wide' },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await within(await list(c)).findAllByRole('option')).toHaveLength(4);
    await expect(c.getByText('Select a closed PR')).toBeInTheDocument();
  },
};

export const OnPhone: Story = {
  tags: ['snapshot'],
  beforeEach: at('#tab=history'),
  parameters: { layoutMode: 'narrow' },
};

export const OnTablet: Story = {
  beforeEach: at('#tab=history&outcome=closed'),
  parameters: { layoutMode: 'medium' },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await waitFor(async () => expect(await within(await list(c)).findAllByRole('option')).toHaveLength(2));
    await expect(c.getByRole('combobox', { name: 'Outcome' })).toHaveValue('closed');
  },
};

export const ClosedPrReadOnly: Story = {
  tags: ['snapshot'],
  beforeEach: at('#tab=history'),
  parameters: { layoutMode: 'wide' },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click((await within(await list(c)).findAllByRole('option'))[0] as HTMLElement);
    const detail = await c.findByRole('article');
    await expect(within(detail).getByText('Closed: read-only')).toBeInTheDocument();
    await expect(within(detail).getByText('Filter names are not trimmed')).toBeInTheDocument();
    await expect(within(detail).queryByRole('textbox')).toBeNull();
  },
};

export const ClosedPrOnPhone: Story = {
  tags: ['snapshot'],
  beforeEach: at('#tab=history'),
  parameters: { layoutMode: 'narrow' },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click((await within(await list(c)).findAllByRole('option'))[2] as HTMLElement);
    await expect(await c.findByRole('heading', { level: 1, name: 'Replace the hand-rolled date parser' })).toBeInTheDocument();
    await expect(c.getByText(/The AI review raised no findings\. That is not approval/)).toBeInTheDocument();
  },
};

export const SkippedAndNotRun: Story = {
  beforeEach: at('#tab=history&sel=ado%3Adata%23207'),
  parameters: { layoutMode: 'wide' },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('AI review skipped: Over the size limit.')).toBeInTheDocument();
  },
};

export const Empty: Story = {
  args: { api: fakeHistoryApi({ entries: [] }) },
  tags: ['snapshot'],
  beforeEach: at('#tab=history'),
  parameters: { layoutMode: 'wide' },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText(/History fills as you work on PRs/)).toBeInTheDocument();
  },
};

export const NoMatch: Story = {
  beforeEach: at('#tab=history&q=nothing+like+this'),
  parameters: { layoutMode: 'wide' },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await c.findByText('No closed PRs match these filters')).toBeInTheDocument();
    await expect(c.getAllByRole('button', { name: 'Clear filters' }).length).toBeGreaterThan(0);
  },
};

export const LoadFailed: Story = {
  args: { api: fakeHistoryApi({ failHistory: true }) },
  beforeEach: at('#tab=history'),
  parameters: { layoutMode: 'wide' },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await c.findByRole('alert')).toHaveTextContent('Could not load History');
    await userEvent.click(c.getByRole('button', { name: 'Try again' }));
    await expect(await within(await list(c)).findAllByRole('option')).toHaveLength(4);
  },
};

export const NoLongerInHistory: Story = {
  beforeEach: at('#tab=history&sel=gh%3Agone'),
  parameters: { layoutMode: 'wide' },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('This PR is no longer in History')).toBeInTheDocument();
  },
};
