import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, within } from 'storybook/test';
import { ApiError, type ScreenPlace } from '@prdash/shared';
import { QueueScreen } from './QueueScreen.js';
import { fakeQueueApi, ITEMS, NO_LINE_COUNTS_ITEM, UNKNOWN_ITEM } from './queue-fixtures.js';

/** The screen with its address held in state, as the shell holds it. */
function Held({ api, start }: { api: ReturnType<typeof fakeQueueApi>; start: ScreenPlace }) {
  const [place, setPlace] = useState(start);
  return <QueueScreen api={api} place={place} go={setPlace} replace={setPlace} />;
}

const meta = {
  title: 'Ranking/Full queue',
  component: Held,
  parameters: { layout: 'fullscreen', docs: { description: { component: 'The Full queue: views, ranked rows and the details of the chosen PR. Fictional data. The shell draws the header above it.' } } },
  args: { api: fakeQueueApi(), start: { tab: 'queue', params: {} } },
} satisfies Meta<typeof Held>;
export default meta;
type Story = StoryObj<typeof meta>;

export const WaitingOnMe: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const list = await c.findByRole('listbox', { name: 'Pull requests' });
    await expect(within(list).getAllByRole('option')).toHaveLength(ITEMS.length);
    await expect(c.getByTestId('queue-count')).toHaveTextContent('4 PRs');
  },
};

export const Selected: Story = {
  args: { start: { tab: 'queue', params: { sel: ITEMS[0]?.prKey ?? '' } } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const detail = await c.findByRole('article');
    await expect(within(detail).getByRole('heading', { name: 'Ranking and provenance' })).toBeInTheDocument();
    await expect(within(detail).getByTestId('why-total')).toHaveTextContent('92');
  },
};

export const NoFindingsIsNotApproval: Story = {
  args: { start: { tab: 'queue', params: { sel: ITEMS[1]?.prKey ?? '' } } },
  play: async ({ canvasElement }) => {
    const detail = await within(canvasElement).findByRole('article');
    await expect(detail).toHaveTextContent('not approval and not a sign the PR is safe');
  },
};

export const UnknownFacts: Story = {
  args: { api: fakeQueueApi({ items: [UNKNOWN_ITEM] }), start: { tab: 'queue', params: { sel: UNKNOWN_ITEM.prKey } } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const list = await c.findByRole('listbox', { name: 'Pull requests' });
    await expect(within(list).getByText('Risk unknown')).toBeInTheDocument();
    await expect(within(list).getByText('No checks required')).toBeInTheDocument();
    await expect(within(list).getByText('0/unknown approvals')).toBeInTheDocument();
    const detail = await c.findByRole('article');
    await expect(detail).toHaveTextContent('Not scored, unknown');
    await expect(within(detail).queryByText(/Low risk/)).not.toBeInTheDocument();
  },
};

export const Loading: Story = { args: { api: fakeQueueApi({ never: true }) } };

export const NothingWaiting: Story = {
  args: { api: fakeQueueApi({ items: [] }) },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('The Full queue is empty')).toBeInTheDocument();
  },
};

export const NoMatch: Story = {
  args: { start: { tab: 'queue', params: { risk: 'low', source: 'ado' } } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await c.findByText('No pull requests match these filters')).toBeInTheDocument();
    await userEvent.click(c.getAllByRole('button', { name: 'Clear filters' })[0] as HTMLElement);
    await expect(await c.findByRole('listbox', { name: 'Pull requests' })).toBeInTheDocument();
  },
};

export const FailedToLoad: Story = {
  args: { api: fakeQueueApi({ fail: new ApiError(500, 'internal', 'The service had a problem.') }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await c.findByRole('alert')).toHaveTextContent('Could not load the queue');
    await userEvent.click(c.getByRole('button', { name: 'Try again' }));
    await expect(await c.findByRole('listbox', { name: 'Pull requests' })).toBeInTheDocument();
  },
};

/** Drafts left out (the default): one line says how many (AC-F02-1.5). */
export const DraftsHidden: Story = {
  args: { api: fakeQueueApi({ hiddenDrafts: 2 }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await c.findByRole('listbox', { name: 'Pull requests' });
    await expect(c.getByTestId('queue-hidden-drafts')).toHaveTextContent('2 draft PRs hidden. Turn on Show draft PRs in Settings to list them.');
  },
};

/** Drafts shown (the switch is on): the row says Draft. */
export const DraftShown: Story = {
  args: { api: fakeQueueApi({ items: [{ ...UNKNOWN_ITEM, draft: true }, ...ITEMS] }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const list = await c.findByRole('listbox', { name: 'Pull requests' });
    await expect(within(list).getByText('Draft')).toBeInTheDocument();
    await expect(c.queryByTestId('queue-hidden-drafts')).not.toBeInTheDocument();
  },
};

/** Azure DevOps gives no line counts: the row says the size is not known and how many files, never +0 -0 (#651). */
export const SizeNotKnown: Story = {
  args: { api: fakeQueueApi({ items: [NO_LINE_COUNTS_ITEM] }), start: { tab: 'queue', params: { sel: NO_LINE_COUNTS_ITEM.prKey } } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const list = await c.findByRole('listbox', { name: 'Pull requests' });
    await expect(within(list).getByText('size not known, 3 files')).toBeInTheDocument();
    await expect(within(list).queryByText(/\+0/)).not.toBeInTheDocument();
    await expect(within(list).queryByText('Over size budget')).not.toBeInTheDocument();
    await expect(await c.findByRole('article')).toHaveTextContent('size not known, 3 files');
  },
};
