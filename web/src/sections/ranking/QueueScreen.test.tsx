// @vitest-environment jsdom
import './test-setup.js';
import { act, render, screen, waitFor } from '@testing-library/react';
import { LIVE_KEY_CRITERIA, LIVE_KEY_PULL_REQUESTS, type ScreenPlace } from '@prdash/shared';
import { describe, expect, it } from 'vitest';
import { QueueScreen } from './QueueScreen.js';
import { VIEWS, fakeQueueApi } from './queue-fixtures.js';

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
