// @vitest-environment jsdom
import './test-setup.js';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { CHIP_NOW, FAILED, fakeSync, status } from './chip-fixtures.js';
import { SyncBanner } from './SyncBanner.js';

// F18 T016 (AC-F18-3.3, AC-F18-3.8): the notice above the lists. The service is faked at the status and Sync now routes.

const show = (fake: ReturnType<typeof fakeSync>, extra: Partial<Parameters<typeof SyncBanner>[0]> = {}) =>
  render(<SyncBanner api={fake.api} live={fake.live} now={() => CHIP_NOW} refreshMs={60_000} online {...extra} />);

describe('the sync banner @AC-F18-3.3 @AC-F18-3.8', () => {
  it('shows nothing while all is well', async () => {
    const fake = fakeSync([status('synced')]);
    const { container } = show(fake);
    await waitFor(() => expect(fake.calls.status).toBe(1));
    expect(container).toBeEmptyDOMElement();
  });

  it('says what failed and offers Try again, which runs a poll now and reads the status again', async () => {
    const fake = fakeSync([FAILED], { onNow: (set) => set([status('synced')]) });
    show(fake);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not sync github.com');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(fake.asked).toEqual([{}]);
  });

  it('says an expired sign-in and hands Reconnect to the caller, never syncing', async () => {
    const onReconnect = vi.fn();
    const fake = fakeSync([status('failed', { reason: 'credential rejected' })]);
    show(fake, { onReconnect });
    await screen.findByText('Your github.com sign-in has expired');
    await userEvent.click(screen.getByRole('button', { name: 'Reconnect' }));
    expect(onReconnect).toHaveBeenCalledTimes(1);
    expect(fake.calls.now).toBe(0);
  });

  it('follows the status as the service says it changed', async () => {
    const fake = fakeSync([status('synced')]);
    show(fake);
    await waitFor(() => expect(fake.calls.status).toBe(1));
    fake.set([status('partial', { reason: 'stopped' })]);
    fake.push(['sync.status']);
    await screen.findByText('Partly synced');
  });

  it('says offline when the browser has no network', async () => {
    const fake = fakeSync([FAILED]);
    show(fake, { online: false });
    expect(await screen.findByText('You are offline')).toBeInTheDocument();
  });
});
