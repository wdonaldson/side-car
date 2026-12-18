// @vitest-environment jsdom
import './test-setup.js';
import { act, render, screen, waitFor } from '@testing-library/react';
import { LIVE_KEY_CRITERIA, LIVE_KEY_PULL_REQUESTS, type ScreenPlace } from '@prdash/shared';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import type { DataStateResponse } from '@prdash/shared';
import { describe, expect, it, vi } from 'vitest';
import { NoDataProvider, type NoDataSupport } from '../../ui/index.js';
import { QueueScreen } from './QueueScreen.js';
import { ITEMS, VIEWS, fakeQueueApi } from './queue-fixtures.js';

// F17 T018 (AC-F17-1.1): the queue follows the live channel and the view header names the criterion that decides the view.
// Fictional data; the service is faked at `GET /queue`, and the live channel is a function the test calls.

const PLACE: ScreenPlace = { tab: 'queue', params: {} };

function liveChannel() {
  const listeners = new Set<(keys: readonly string[]) => void>();
  return {
    subscribe: (l: (keys: readonly string[]) => void) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    say: (...keys: string[]) => act(() => listeners.forEach((l) => l(keys))),
    count: () => listeners.size,
  };
}

const noop = () => undefined;
const shown = (api = fakeQueueApi(), live = liveChannel()) => {
  const view = render(<QueueScreen api={api} place={PLACE} go={noop} replace={noop} live={live.subscribe} />);
  return { api, live, view };
};

describe('the view header', () => {
  it('names the view, the version of the criterion that decides it, and links to that criterion', async () => {
    shown();
    const link = await screen.findByRole('link', { name: /Waiting on me, criterion version 2/ });
    expect(link).toHaveAttribute('href', '#tab=settings&scope=global&stab=criteria&crit=view.waiting-on-me');
    expect(link).toHaveTextContent('version 2');
  });

  it('follows the view that is chosen', async () => {
    const api = fakeQueueApi();
    render(<QueueScreen api={api} place={{ tab: 'queue', params: { view: 'stale' } }} go={noop} replace={noop} />);
    const link = await screen.findByRole('link', { name: /Past p75 wait, criterion version 1/ });
    expect(link).toHaveAttribute('href', '#tab=settings&scope=global&stab=criteria&crit=view.past-p75-wait');
  });
});

describe('a change to the criteria', () => {
  it('reads the queue again in place: the new version and count show with no reload, and the list stays while it loads', async () => {
    const { api, live } = shown();
    await screen.findByRole('link', { name: /Waiting on me, criterion version 2/ });
    expect(screen.getByTestId('queue-count')).toHaveTextContent('4 PRs');
    const asked = api.asked.length;
    api.setViews(VIEWS.map((v) => (v.id === 'mine' ? { ...v, version: 3, count: 3 } : v)));
    live.say(LIVE_KEY_CRITERIA);
    expect(await screen.findByRole('link', { name: /Waiting on me, criterion version 3/ })).toBeInTheDocument();
    expect(api.asked.length).toBe(asked + 1);
    expect(screen.queryByRole('status', { name: /Loading/ })).not.toBeInTheDocument();
    expect(screen.getByRole('listbox', { name: 'Pull requests' })).toBeInTheDocument();
  });

  it('ignores a key that is not the criteria\'s, and stops listening when the screen goes', async () => {
    const { api, live, view } = shown();
    await screen.findByRole('link', { name: /Waiting on me/ });
    const asked = api.asked.length;
    live.say(LIVE_KEY_PULL_REQUESTS, 'directory');
    await new Promise((r) => setTimeout(r, 20));
    expect(api.asked.length).toBe(asked);
    expect(live.count()).toBe(1);
    view.unmount();
    expect(live.count()).toBe(0);
  });

  it('says nothing and keeps what is shown when the new read fails', async () => {
    const { api, live } = shown();
    await screen.findByRole('link', { name: /Waiting on me/ });
    const real = api.queue;
    api.queue = () => Promise.reject(new Error('down'));
    live.say(LIVE_KEY_CRITERIA);
    await waitFor(() => expect(screen.queryByText('Could not load the queue')).not.toBeInTheDocument());
    api.queue = real;
    expect(screen.getByRole('listbox', { name: 'Pull requests' })).toBeInTheDocument();
  });
});

// F18 T038 (AC-F18-8.2, 8.5, 8.7): an empty queue says why through the one component, from the data state the shell reads and the
// facts the view knows, and never in a sentence of its own.
describe('an empty queue @AC-F18-8.7', () => {
  const state = (data: DataStateResponse): NoDataSupport => ({ read: { state: 'ready', data }, sample: false, canSample: true, act: vi.fn() });
  const withState = (support: NoDataSupport, node: ReactNode) => render(<NoDataProvider value={support}>{node}</NoDataProvider>);
  const empty = (opts = {}) => fakeQueueApi({ items: [], all: 0, ...opts });
  const contoso = { sourceId: 'gh:a', displayName: 'Contoso', state: 'synced', credential: 'ok' } as const;

  it('with no source says so and offers sample data, not the old sentence @AC-F18-8.1', async () => {
    const support = state({ phase: 'no-source', sources: [], openPrs: null });
    withState(support, <QueueScreen api={empty()} place={PLACE} go={noop} replace={noop} />);
    expect(await screen.findByText('No source yet')).toBeInTheDocument();
    expect(screen.queryByText(/The Full queue is empty/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Try with sample data' }));
    expect(support.act).toHaveBeenCalledWith('try-sample');
  });

  it('with a source connected and nothing open says that, never that no source is connected @AC-F18-8.2', async () => {
    withState(state({ phase: 'ready', sources: [contoso], openPrs: 0 }), <QueueScreen api={empty()} place={PLACE} go={noop} replace={noop} />);
    expect(await screen.findByText('No open pull requests')).toBeInTheDocument();
    expect(screen.queryByText(/No source/i)).toBeNull();
  });

  it('says how many drafts the setting hides, beside the reason @AC-F18-8.5', async () => {
    withState(state({ phase: 'ready', sources: [contoso], openPrs: 2 }), <QueueScreen api={empty({ hiddenDrafts: 2 })} place={PLACE} go={noop} replace={noop} />);
    expect(await screen.findByText('Nothing in this view')).toBeInTheDocument();
    expect(screen.getByText(/2 draft PRs hidden/)).toBeInTheDocument();
  });

  it('names the filter that hid the rows and Clear filters removes it @AC-F18-8.5', async () => {
    const replace = vi.fn();
    withState(state({ phase: 'ready', sources: [contoso], openPrs: 4 }), <QueueScreen api={fakeQueueApi({ items: ITEMS.filter((i) => i.source === 'ado') })} place={{ tab: 'queue', params: { source: 'github' } }} go={noop} replace={replace} />);
    expect(await screen.findByText('No pull requests match Source: GitHub')).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole('button', { name: 'Clear filters' }).at(-1) as HTMLElement);
    expect(replace).toHaveBeenLastCalledWith({ tab: 'queue', params: {} });
  });

  it('a view with nothing in it names the view and offers Show all open with the count @AC-F18-8.5', async () => {
    const replace = vi.fn();
    withState(state({ phase: 'ready', sources: [contoso], openPrs: 4 }), <QueueScreen api={fakeQueueApi({ items: [] , all: 4 })} place={PLACE} go={noop} replace={replace} />);
    expect(await screen.findByText('No pull requests in Waiting on me')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Show all open (4)' }));
    expect(replace).toHaveBeenLastCalledWith(expect.objectContaining({ tab: 'queue', params: expect.objectContaining({ view: 'all' }) as unknown }));
  });
});
