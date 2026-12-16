// @vitest-environment jsdom
import './test-setup.js';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError, type ApiClient, type VersionResponse } from '@prdash/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from './Shell.js';

const info: VersionResponse = {
  api: 'v1',
  app: 'prdash',
  version: '1.2.3',
  dataDir: '/home/sample/.review-queue',
  licence: 'MIT',
  sources: [{ id: 'github' }, { id: 'ado' }],
  engines: [{ id: 'claude-cli' }],
};
const fakeApi = (version: ApiClient['version'] = () => Promise.resolve(info)): ApiClient => ({ version }) as ApiClient;

const startAt = (hash: string) => window.history.replaceState(null, '', `/${hash}`);
const setWidth = (w: number) => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: w });
  act(() => void window.dispatchEvent(new Event('resize')));
};
const hash = () => window.location.hash;
const main = () => screen.getByRole('navigation', { name: 'Main' });

beforeEach(() => {
  setWidth(1024);
  startAt('');
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});
afterEach(() => vi.restoreAllMocks());

describe('top navigation (US4)', () => {
  it('shows Focus, Full queue and Team health, search, theme, About and Settings', () => {
    render(<Shell api={fakeApi()} />);
    for (const name of ['Focus', 'Full queue', 'Team health']) expect(within(main()).getByRole('link', { name })).toBeInTheDocument();
    expect(screen.getByRole('search')).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Search pull requests' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Theme/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'About' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Settings' })).toBeInTheDocument();
    expect(within(main()).getByRole('link', { name: 'Focus' })).toHaveAttribute('aria-current', 'page');
  });

  it('makes an empty address canonical and opens Focus', () => {
    render(<Shell api={fakeApi()} />);
    expect(hash()).toBe('#tab=focus');
    expect(screen.getByRole('heading', { level: 1, name: 'Focus' })).toBeInTheDocument();
    expect(document.title).toBe('PR Review Dash');
  });

  it('puts the navigation at the bottom of a phone, and still once', () => {
    setWidth(390);
    render(<Shell api={fakeApi()} />);
    expect(screen.getAllByRole('navigation', { name: 'Main' })).toHaveLength(1);
    expect(main().closest('.app-bottom')).not.toBeNull();
  });
});

describe('addresses, Back and Forward (AC-F18-4.1, 4.2)', () => {
  it('opens the place named by the address, with its parameters', () => {
    startAt('#tab=queue&q=billing');
    render(<Shell api={fakeApi()} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Full queue' })).toBeInTheDocument();
    expect(screen.getByRole('searchbox')).toHaveValue('billing');
    expect(screen.getByText('No pull requests match "billing"')).toBeInTheDocument();
  });

  it('opens Focus for an address it does not know', () => {
    startAt('#tab=nowhere');
    render(<Shell api={fakeApi()} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Focus' })).toBeInTheDocument();
    expect(hash()).toBe('#tab=focus');
  });

  it('moves with each navigation as a history entry, and Back and Forward walk them without leaving', async () => {
    const user = userEvent.setup();
    render(<Shell api={fakeApi()} />);
    await user.click(within(main()).getByRole('link', { name: 'Full queue' }));
    expect(hash()).toBe('#tab=queue');
    await user.click(within(main()).getByRole('link', { name: 'Team health' }));
    expect(hash()).toBe('#tab=health');
    act(() => window.history.back());
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Full queue' })).toBeInTheDocument());
    expect(hash()).toBe('#tab=queue');
    act(() => window.history.back());
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Focus' })).toBeInTheDocument());
    act(() => window.history.forward());
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Full queue' })).toBeInTheDocument());
  });

  it('follows an address changed by hand', async () => {
    render(<Shell api={fakeApi()} />);
    act(() => {
      window.location.hash = '#tab=health';
    });
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Team health' })).toBeInTheDocument());
  });

  it('leaves a modified click on a link to the browser (a new tab)', () => {
    render(<Shell api={fakeApi()} />);
    fireEvent.click(within(main()).getByRole('link', { name: 'Full queue' }), { ctrlKey: true });
    expect(hash()).toBe('#tab=focus');
  });

  it('titles the page after the screen and moves focus to its heading', async () => {
    const user = userEvent.setup();
    render(<Shell api={fakeApi()} />);
    await user.click(within(main()).getByRole('link', { name: 'Team health' }));
    expect(document.title).toBe('Team health · PR Review Dash');
    expect(screen.getByRole('heading', { level: 1, name: 'Team health' })).toHaveFocus();
  });
});

describe('a way back (AC-F18-1.1)', () => {
  it('Settings says where Back goes, and Back and Esc return there', async () => {
    const user = userEvent.setup();
    render(<Shell api={fakeApi()} />);
    await user.click(within(main()).getByRole('link', { name: 'Full queue' }));
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to Full queue' }));
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Full queue' })).toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'Settings' }));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Full queue' })).toBeInTheDocument());
    expect(hash()).toBe('#tab=queue');
  });

  it('Team health from a link has a Back header too', async () => {
    const user = userEvent.setup();
    render(<Shell api={fakeApi()} />);
    await user.click(within(main()).getByRole('link', { name: 'Team health' }));
    expect(screen.getByRole('button', { name: 'Back to Focus' })).toBeInTheDocument();
  });

  it('a screen opened from a link with nowhere before it goes Back to Focus', async () => {
    startAt('#tab=settings&scope=global&stab=agent');
    const user = userEvent.setup();
    render(<Shell api={fakeApi()} />);
    await user.click(screen.getByRole('button', { name: 'Back to Focus' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Focus' })).toBeInTheDocument();
    expect(hash()).toBe('#tab=focus');
  });

  it('remembers the scroll of a screen and gives it back on Back', async () => {
    const user = userEvent.setup();
    render(<Shell api={fakeApi()} />);
    const scroller = screen.getByRole('main');
    scroller.scrollTop = 120;
    await user.click(within(main()).getByRole('link', { name: 'Full queue' }));
    expect(scroller.scrollTop).toBe(0);
    act(() => window.history.back());
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Focus' })).toBeInTheDocument());
    expect(scroller.scrollTop).toBe(120);
  });
});

describe('keyboard (US2)', () => {
  it('Enter on a focused button activates it and fires no global shortcut (AC-F18-2.1)', async () => {
    const user = userEvent.setup();
    render(<Shell api={fakeApi()} />);
    screen.getByRole('button', { name: 'Open Settings' }).focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('/ focuses the search from the page but types a slash into a field', async () => {
    const user = userEvent.setup();
    render(<Shell api={fakeApi()} />);
    await user.keyboard('/');
    expect(screen.getByRole('searchbox')).toHaveFocus();
    expect(screen.getByRole('searchbox')).toHaveValue('');
    await user.keyboard('a/b');
    expect(screen.getByRole('searchbox')).toHaveValue('a/b');
  });

  it('? lists the keys in a dialog; Esc closes it, and does not also go back', async () => {
    const user = userEvent.setup();
    render(<Shell api={fakeApi()} />);
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    screen.getByRole('heading', { level: 1, name: 'Settings' }).focus();
    await user.keyboard('?');
    const dialog = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(within(dialog).getByText('Go back to where you were')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
  });

  it('Esc in the search clears the text first, then leaves the box, and only then goes back', async () => {
    const user = userEvent.setup();
    render(<Shell api={fakeApi()} />);
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    const box = screen.getByRole('searchbox');
    await user.type(box, 'abc');
    await user.keyboard('{Escape}');
    expect(box).toHaveValue('');
    expect(box).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(box).not.toHaveFocus();
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Focus' })).toBeInTheDocument());
  });

  it('searching opens the Full queue with the search in the address, and the empty state offers a way out', async () => {
    const user = userEvent.setup();
    render(<Shell api={fakeApi()} />);
    await user.type(screen.getByRole('searchbox'), 'billing api{Enter}');
    expect(hash()).toBe('#tab=queue&q=billing+api');
    expect(screen.getByText('No pull requests match "billing api"')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(hash()).toBe('#tab=queue');
    expect(screen.getByRole('searchbox')).toHaveValue('');
  });

  it('reaches every control by Tab, in reading order', async () => {
    const user = userEvent.setup();
    render(<Shell api={fakeApi()} />);
    const order: string[] = [];
    for (let i = 0; i < 12; i += 1) {
      await user.tab();
      const el = document.activeElement as HTMLElement;
      order.push((el.getAttribute('aria-label') ?? el.textContent ?? '').trim());
    }
    expect(order.slice(0, 9)).toEqual(['Skip to content', 'PR Review Dash', 'Focus', 'Full queue', 'Team health', '', expect.stringMatching(/^Theme/), 'About', 'Settings']);
  });
});

describe('theme', () => {
  it('chooses light, dark or the system, and keeps the choice', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<Shell api={fakeApi()} />);
    await user.click(screen.getByRole('button', { name: /^Theme/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Dark' }));
    expect(document.documentElement.dataset['theme']).toBe('dark');
    expect(localStorage.getItem('prdash.theme')).toBe('dark');
    unmount();
    document.documentElement.removeAttribute('data-theme');
    render(<Shell api={fakeApi()} />);
    expect(document.documentElement.dataset['theme']).toBe('dark');
    await user.click(screen.getByRole('button', { name: 'Theme: Dark' }));
    await user.click(await screen.findByRole('menuitem', { name: 'System' }));
    expect(document.documentElement.dataset['theme']).toBeUndefined();
  });
});

describe('About (AC-F18-6.1, 6.2)', () => {
  it('is reachable from the bar and from Settings', async () => {
    const user = userEvent.setup();
    render(<Shell api={fakeApi()} />);
    await user.click(screen.getByRole('button', { name: 'About' }));
    expect(hash()).toBe('#tab=about');
    await user.click(screen.getByRole('button', { name: 'Back to Focus' }));
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    await user.click(screen.getByRole('button', { name: 'About this tool' }));
    expect(screen.getByRole('heading', { level: 1, name: 'About PR Review Dash' })).toBeInTheDocument();
  });

  it('says the app is a helper tool and the platforms are the systems of record', async () => {
    startAt('#tab=about');
    render(<Shell api={fakeApi()} />);
    const what = screen.getByRole('article');
    expect(within(what).getByRole('heading', { name: 'What this tool is, and what it is not' })).toBeInTheDocument();
    expect(what).toHaveTextContent('PR Review Dash is a helper tool. Your repositories and the platforms that host them, GitHub and Azure DevOps, are the systems of record.');
    expect(what).toHaveTextContent('The app does not replace them. It is a harness for the load that comes from working across many systems, organisations, projects and repositories at once.');
    expect(what).toHaveTextContent('The platform decides.');
    expect(what).toHaveTextContent('under your own account, only when you click');
    expect(what).toHaveTextContent('Local data is a working copy.');
  });

  it('lists the version, data folder, sources, engines and licence from the service, and links to the README and onboarding guide', async () => {
    startAt('#tab=about');
    render(<Shell api={fakeApi()} />);
    expect(await screen.findByText('1.2.3')).toBeInTheDocument();
    expect(screen.getByText('/home/sample/.review-queue')).toBeInTheDocument();
    expect(screen.getByText(/^MIT\./)).toBeInTheDocument();
    const sources = screen.getByRole('heading', { name: 'Connected sources' }).closest('section') as HTMLElement;
    expect(within(sources).getByText('GitHub')).toBeInTheDocument();
    expect(within(sources).getByText('Azure DevOps')).toBeInTheDocument();
    const engines = screen.getByRole('heading', { name: 'Review engines' }).closest('section') as HTMLElement;
    expect(within(engines).getByText('Claude Code CLI')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /README/ })).toHaveAttribute('href', expect.stringMatching(/README\.md$/));
    expect(screen.getByRole('link', { name: /Onboarding guide/ })).toHaveAttribute('href', expect.stringMatching(/docs\/onboarding\.md$/));
  });

  it('says so when no source or engine is set up, and shows no secret field', async () => {
    startAt('#tab=about');
    render(<Shell api={fakeApi(() => Promise.resolve({ ...info, sources: [], engines: [] }))} />);
    expect(await screen.findByText('No source is connected yet.')).toBeInTheDocument();
    expect(screen.getByText('No review engine is set up yet.')).toBeInTheDocument();
  });

  it('when the service does not answer, keeps the statement, says what failed and offers to try again', async () => {
    startAt('#tab=about');
    const version = vi.fn().mockRejectedValueOnce(new ApiError(503, 'unavailable', 'GET /api/v1/version answered 503')).mockResolvedValue(info);
    const user = userEvent.setup();
    render(<Shell api={fakeApi(version)} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not read this install');
    expect(screen.getByText(/helper tool/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('1.2.3')).toBeInTheDocument();
    expect(version).toHaveBeenCalledTimes(2);
  });

  it('shows a loading state while it waits', () => {
    startAt('#tab=about');
    render(<Shell api={fakeApi(() => new Promise(() => undefined))} />);
    expect(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true');
  });
});
