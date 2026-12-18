import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, within } from 'storybook/test';
import { ApiError, LIVE_KEY_CRITERIA, type ScreenPlace } from '@prdash/shared';
import type { LiveSubscribe } from '../sync/index.js';
import { QueueScreen } from './QueueScreen.js';
import { fakeQueueApi, ITEMS, NO_LINE_COUNTS_ITEM, UNKNOWN_ITEM, VIEWS } from './queue-fixtures.js';

/** The screen with its address held in state, as the shell holds it. */
function Held({ api, start, live }: { api: ReturnType<typeof fakeQueueApi>; start: ScreenPlace; live?: LiveSubscribe }) {
  const [place, setPlace] = useState(start);
  return <QueueScreen api={api} place={place} go={setPlace} replace={setPlace} {...(live === undefined ? {} : { live })} />;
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
    await expect(within(list).getByText('No checks reported')).toBeInTheDocument();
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
    await expect(await within(canvasElement).findByText('Nothing to list')).toBeInTheDocument();
  },
};

export const NoMatch: Story = {
  args: { start: { tab: 'queue', params: { risk: 'low', source: 'ado' } } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await c.findByText('No pull requests match Source: Azure DevOps, Risk: low')).toBeInTheDocument();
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

/** The header names the criterion that decides the view, its version in force, and links to it in Settings (F17 T018). */
export const CriterionInTheHeader: Story = {
  play: async ({ canvasElement }) => {
    const link = await within(canvasElement).findByRole('link', { name: /Waiting on me, criterion version 2/ });
    await expect(link).toHaveTextContent('Criterion version 2');
    await expect(link).toHaveAttribute('href', '#tab=settings&scope=global&stab=criteria&crit=view.waiting-on-me');
  },
};

/** A change to the criteria reads the queue again in place: the new version and count show, and the rows stay on screen. */
export const FollowsTheCriteria: Story = {
  render: () => {
    const api = fakeQueueApi();
    let say: ((keys: readonly string[]) => void) | undefined;
    const live: LiveSubscribe = (listener) => {
      say = listener;
      return () => undefined;
    };
    return (
      <>
        <button
          type="button"
          onClick={() => {
            api.setViews(VIEWS.map((v) => (v.id === 'mine' ? { ...v, version: 3, count: 3 } : v)));
            say?.([LIVE_KEY_CRITERIA]);
          }}
        >
          Change the criterion
        </button>
        <Held api={api} start={{ tab: 'queue', params: {} }} live={live} />
      </>
    );
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await c.findByRole('link', { name: /criterion version 2/ });
    await userEvent.click(c.getByRole('button', { name: 'Change the criterion' }));
    await expect(await c.findByRole('link', { name: /criterion version 3/ })).toBeInTheDocument();
    await expect(c.getByRole('listbox', { name: 'Pull requests' })).toBeInTheDocument();
  },
};
