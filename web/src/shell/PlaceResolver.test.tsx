// @vitest-environment jsdom
import './test-setup.js';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ApiClient } from '@prdash/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrStatusSource } from './app/pr-status.js';
import { Shell } from './Shell.js';

// The edge cases of F18: a place that no longer exists returns to its list with a note, and a link to a pull
// request the user cannot see says so and opens Focus. The status comes from a stand-in the test controls.
const api = { dataState: () => Promise.resolve({ phase: 'ready', sources: [], openPrs: 0 }), version: () => Promise.resolve({ api: 'v1', app: 'prdash', version: '1', dataDir: '/x', licence: 'MIT', sources: [], engines: [] }) } as unknown as ApiClient;
const GH = 'gh:github.com/acme/api#412';
const startAt = (hash: string) => window.history.replaceState(null, '', `/${hash}`);
const hash = () => window.location.hash;

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 });
  startAt('');
});

describe('a place that no longer exists (T007)', () => {
  it('returns a pull request that closed meanwhile to its list, keeps the view, and says so', async () => {
    startAt(`#tab=queue&view=stale&sel=${encodeURIComponent(GH)}`);
    const status = vi.fn<PrStatusSource>().mockResolvedValue('closed');
    render(<Shell api={api} prStatus={status} />);
    const note = (await screen.findByText('acme/api#412 is no longer open')).closest('[role="status"]');
    if (note === null) throw new Error('the note is not announced as a status');
    expect(note).toHaveTextContent('acme/api#412 is no longer open');
    expect(note).toHaveTextContent('merged or closed');
    expect(hash()).toBe('#tab=queue&view=stale');
    expect(status).toHaveBeenCalledWith(GH);
  });

  it('opens Focus with a note for a pull request the user cannot see', async () => {
    startAt(`#tab=queue&sel=${encodeURIComponent(GH)}`);
    render(<Shell api={api} prStatus={() => Promise.resolve('unseen')} />);
    expect(await screen.findByText(/You cannot open acme\/api#412/)).toBeInTheDocument();
    expect(hash()).toBe('#tab=focus');
    expect(screen.getByRole('heading', { level: 1, name: 'Focus' })).toBeInTheDocument();
  });

  it('leaves an open pull request, an unknown status and a place without one alone, and asks nothing for the last', async () => {
    startAt(`#tab=queue&sel=${encodeURIComponent(GH)}`);
    const { unmount } = render(<Shell api={api} prStatus={() => Promise.resolve('open')} />);
    await act(async () => undefined);
    expect(hash()).toBe(`#tab=queue&sel=${encodeURIComponent(GH)}`);
    expect(screen.queryByText(/no longer open/)).toBeNull();
    unmount();
    const unknown = render(<Shell api={api} prStatus={() => Promise.resolve(null)} />);
    await act(async () => undefined);
    expect(hash()).toBe(`#tab=queue&sel=${encodeURIComponent(GH)}`);
    unknown.unmount();
    startAt('#tab=queue');
    const status = vi.fn<PrStatusSource>();
    render(<Shell api={api} prStatus={status} />);
    await act(async () => undefined);
    expect(status).not.toHaveBeenCalled();
  });

  it('checks again when the browser returns to a place, and replaces it so Back does not come back', async () => {
    startAt('#tab=queue&view=all');
    const status = vi.fn<PrStatusSource>().mockResolvedValue('open');
    render(<Shell api={api} prStatus={status} />);
    await act(async () => undefined);
    window.history.pushState(null, '', `#tab=queue&view=all&sel=${encodeURIComponent(GH)}`);
    window.history.pushState(null, '', '#tab=health');
    status.mockResolvedValue('closed');
    act(() => window.history.back());
    await screen.findByText(/no longer open/);
    expect(hash()).toBe('#tab=queue&view=all');
  });

  it('drops the note on Dismiss, and when the user moves on', async () => {
    startAt(`#tab=queue&sel=${encodeURIComponent(GH)}`);
    render(<Shell api={api} prStatus={() => Promise.resolve('unseen')} />);
    await screen.findByText(/You cannot open/);
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(/You cannot open/)).toBeNull();
  });

  it('does not act on an answer for a place the user has already left', async () => {
    startAt(`#tab=queue&sel=${encodeURIComponent(GH)}`);
    let answer: (s: 'closed') => void = () => undefined;
    render(<Shell api={api} prStatus={() => new Promise((resolve) => (answer = resolve))} />);
    act(() => void (window.location.hash = '#tab=health'));
    await act(async () => answer('closed'));
    await waitFor(() => expect(hash()).toBe('#tab=health'));
    expect(screen.queryByText(/no longer open/)).toBeNull();
  });
});
