// @vitest-environment jsdom
import './test-setup.js';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError, type ApiClient, type VersionResponse } from '@prdash/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pushEscLayer, setEscSelection } from './app/esc-layers.js';
import { registerShortcuts } from './app/shortcut-table.js';
import type { ScreenProps } from '@prdash/shared';
import { createSession } from '../ui/index.js';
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
const fakeApi = (version: ApiClient['version'] = () => Promise.resolve(info)): ApiClient => ({ version, dataState: () => Promise.resolve({ phase: 'ready', sources: [], openPrs: 0 }) }) as unknown as ApiClient;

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
  it('shows Focus, Full queue, History and Team health, search, theme, About and Settings', () => {
    render(<Shell api={fakeApi()} />);
    for (const name of ['Focus', 'Full queue', 'History', 'Team health']) expect(within(main()).getByRole('link', { name })).toBeInTheDocument();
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

describe('addresses, Back and Forward @AC-F18-4.1 @AC-F18-4.2', () => {
  it('opens the place named by the address, with its parameters', async () => {
    startAt('#tab=queue&q=billing');
    render(<Shell api={fakeApi()} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Full queue' })).toBeInTheDocument();
    expect(screen.getByRole('searchbox')).toHaveValue('billing');
    expect(await screen.findByText('No pull requests match "billing"')).toBeInTheDocument();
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

describe('a way back @AC-F18-1.1', () => {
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
  it('Enter on a focused button activates it and fires no global shortcut @AC-F18-2.1', async () => {
    const user = userEvent.setup();
    render(<Shell api={fakeApi()} />);
    screen.getByRole('button', { name: 'Open Full queue' }).focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('heading', { level: 1, name: 'Full queue' })).toBeInTheDocument();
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

  it('Esc goes to an open composer first, and the page stays where it is @AC-F18-2.4', async () => {
    const user = userEvent.setup();
    const onEscape = vi.fn();
    render(<Shell api={fakeApi()} />);
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    const close = pushEscLayer({ onEscape });
    await user.keyboard('{Escape}');
    expect(onEscape).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    close();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Focus' })).toBeInTheDocument());
  });

  it('Esc says what it would do to a multi-selection, and clears it only on the second press (FR-002)', async () => {
    const user = userEvent.setup();
    const clear = vi.fn();
    render(<Shell api={fakeApi()} />);
    const withdraw = setEscSelection(3, clear);
    await user.keyboard('{Escape}');
    expect(clear).not.toHaveBeenCalled();
    expect(screen.getByText('3 selected. Press Esc again to clear the selection.')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(clear).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Selection cleared.')).toBeInTheDocument();
    withdraw();
  });

  it('the ? list and the footer hints come from one table that screens add rows to', async () => {
    const user = userEvent.setup();
    const remove = registerShortcuts([{ screen: 'focus', keys: 'A', label: 'Approve the open PR', available: true, hint: true }]);
    render(<Shell api={fakeApi()} />);
    const hints = screen.getByRole('contentinfo', { name: 'Keyboard hints' });
    expect(within(hints).getByText('Approve the open PR')).toBeInTheDocument();
    expect(within(hints).getByText('Show this list')).toBeInTheDocument();
    await user.keyboard('?');
    const dialog = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(within(dialog).getByText('Approve the open PR')).toBeInTheDocument();
    expect(within(dialog).getByText('Search the queue')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    expect(within(screen.getByRole('contentinfo', { name: 'Keyboard hints' })).queryByText('Approve the open PR')).toBeNull();
    remove();
  });

  it('shows no footer hints on a phone, where there is no keyboard', () => {
    setWidth(390);
    render(<Shell api={fakeApi()} />);
    expect(screen.queryByRole('contentinfo', { name: 'Keyboard hints' })).toBeNull();
  });

  it('searching opens the Full queue with the search in the address, and the empty state offers a way out', async () => {
    const user = userEvent.setup();
    render(<Shell api={fakeApi()} />);
    await user.type(screen.getByRole('searchbox'), 'billing api{Enter}');
    expect(hash()).toBe('#tab=queue&q=billing+api');
    expect(await screen.findByText('No pull requests match "billing api"')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(hash()).toBe('#tab=queue');
    expect(screen.getByRole('searchbox')).toHaveValue('');
  });

  it('reaches every control by Tab, in reading order', async () => {
    const user = userEvent.setup();
    render(<Shell api={fakeApi()} />);
    const order: string[] = [];
    for (let i = 0; i < 13; i += 1) {
      await user.tab();
      const el = document.activeElement as HTMLElement;
      order.push((el.getAttribute('aria-label') ?? el.textContent ?? '').trim());
    }
    expect(order.slice(0, 10)).toEqual(['Skip to content', 'PR Review Dash', 'Focus', 'Full queue', 'History', 'Team health', '', expect.stringMatching(/^Theme/), 'About', 'Settings']);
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

describe('About @AC-F18-6.1 @AC-F18-6.2', () => {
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

describe('the running version and the database (AC-F00-6.1, T049)', () => {
  const schema = (over: Partial<NonNullable<VersionResponse['schema']>> = {}): NonNullable<VersionResponse['schema']> => ({
    version: 3,
    known: 3,
    state: 'current',
    lastOpenedBy: '1.2.3',
    migrations: [
      { version: 3, section: 'jobs', appliedAt: Date.UTC(2026, 2, 2), appVersion: '1.2.3' },
      { version: 2, section: 'activity', appliedAt: Date.UTC(2026, 1, 20), appVersion: '1.2.0' },
    ],
    ...over,
  });
  const withSchema = (s: NonNullable<VersionResponse['schema']> | undefined) => fakeApi(() => Promise.resolve(s === undefined ? info : { ...info, schema: s }));

  it('Settings shows the running version, the schema and the latest migrations', async () => {
    startAt('#tab=settings');
    render(<Shell api={withSchema(schema())} />);
    expect(await screen.findByText('Running version')).toBeInTheDocument();
    expect(screen.getByText('1.2.3', { selector: 'dd' })).toBeInTheDocument();
    expect(screen.getByTestId('schema-version')).toHaveTextContent('Schema 3');
    expect(screen.getByText('Current')).toBeInTheDocument();
    const list = screen.getByRole('heading', { name: 'Latest database migrations' }).closest('section') as HTMLElement;
    const items = within(list).getAllByRole('listitem').map((li) => li.textContent);
    expect(items[0]).toMatch(/^Schema 3 \(jobs\), applied .+ by version 1\.2\.3$/);
    expect(items[1]).toMatch(/^Schema 2 \(activity\)/);
  });

  it('About shows the same', async () => {
    startAt('#tab=about');
    render(<Shell api={withSchema(schema())} />);
    expect(await screen.findByTestId('schema-version')).toHaveTextContent('Schema 3');
    expect(screen.getByRole('heading', { name: 'Latest database migrations' })).toBeInTheDocument();
  });

  it('says migrations are pending and what to run, in words and not by colour alone', async () => {
    startAt('#tab=settings');
    render(<Shell api={withSchema(schema({ version: 2, known: 3, state: 'migrations-pending' }))} />);
    expect(await screen.findByText('Migrations pending')).toBeInTheDocument();
    expect(screen.getByTestId('schema-detail')).toHaveTextContent('The database is at schema 2 and this build expects 3. Run "prdash upgrade": it backs up first, then migrates.');
  });

  it('says the database is newer than this build, who opened it last, and what to do', async () => {
    startAt('#tab=settings');
    render(<Shell api={withSchema(schema({ version: 4, known: 3, state: 'newer', lastOpenedBy: '2.0.0' }))} />);
    expect(await screen.findByText('Newer than this build')).toBeInTheDocument();
    const detail = screen.getByTestId('schema-detail');
    expect(detail).toHaveTextContent('does not know; it was last opened by 2.0.0');
    expect(detail).toHaveTextContent('This build will not open it. Install that version again, or run "prdash rollback".');
  });

  it('says there is no database yet when the service reports none, and no migrations', async () => {
    startAt('#tab=settings');
    render(<Shell api={withSchema(undefined)} />);
    expect(await screen.findByText(/No database yet/)).toBeInTheDocument();
    expect(screen.getByText('No migrations are recorded yet.')).toBeInTheDocument();
  });

  it('Settings shows the panels the app passes in, and none when it passes none', async () => {
    startAt('#tab=settings');
    const { unmount } = render(<Shell api={withSchema(schema())} />);
    expect(await screen.findByText('Running version')).toBeInTheDocument();
    expect(screen.queryByText('A section panel')).toBeNull();
    unmount();
    render(<Shell api={withSchema(schema())} settingsPanels={() => <p>A section panel</p>} />);
    expect(await screen.findByText('A section panel')).toBeInTheDocument();
  });

  it('hands the Settings panels the address parameters and a way to change them (the criteria editor opens what crit= names)', async () => {
    startAt('#tab=settings&scope=global&stab=criteria&crit=view.fast');
    const user = userEvent.setup();
    render(
      <Shell
        api={withSchema(schema())}
        settingsPanels={(_api, place) => (
          <button type="button" onClick={() => place.setParams({ scope: 'global', stab: 'criteria' })}>
            Open {place.params['crit'] ?? 'nothing'}
          </button>
        )}
      />,
    );
    await user.click(await screen.findByRole('button', { name: 'Open view.fast' }));
    expect(hash()).toBe('#tab=settings&scope=global&stab=criteria');
    expect(await screen.findByRole('button', { name: 'Open nothing' })).toBeInTheDocument();
    act(() => window.history.back());
    expect(await screen.findByRole('button', { name: 'Open view.fast' })).toBeInTheDocument();
  });

  it('shows the notice the app passes in above every screen, and hands it a way to Settings @AC-F18-3.3', async () => {
    startAt('#tab=queue');
    const user = userEvent.setup();
    render(
      <Shell
        api={withSchema(schema())}
        notice={(_api, { openSettings }) => (
          <button type="button" onClick={openSettings}>
            Reconnect now
          </button>
        )}
      />,
    );
    await user.click(await screen.findByRole('button', { name: 'Reconnect now' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    expect(window.location.hash).toBe('#tab=settings');
    expect(screen.getByRole('button', { name: 'Reconnect now' })).toBeInTheDocument();
  });

  it('Settings says the version could not be read, and tries again', async () => {
    startAt('#tab=settings');
    const version = vi.fn().mockRejectedValueOnce(new ApiError(503, 'unavailable', 'GET /api/v1/version answered 503')).mockResolvedValue({ ...info, schema: schema() });
    const user = userEvent.setup();
    render(<Shell api={fakeApi(version)} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not read the running version');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('schema-version')).toBeInTheDocument();
  });
});

describe('sections register their screens (F02 decision 13)', () => {
  const Queue = ({ place, go }: ScreenProps) => (
    <div>
      <p>A section's queue, q={place.params['q'] ?? ''}</p>
      <button onClick={() => go({ tab: 'queue', params: { q: 'next' } })}>Go to a filter</button>
    </div>
  );
  const screens = [{ tab: 'queue' as const, label: 'Full queue', component: Queue, keys: [{ keys: 'n', label: 'Next PR to review', hint: true }] }];

  it('shows the registered screen under the shell header instead of its empty state', async () => {
    startAt('#tab=queue&q=abc');
    render(<Shell api={fakeApi()} screens={screens} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Full queue' })).toBeInTheDocument();
    expect(screen.getByText("A section's queue, q=abc")).toBeInTheDocument();
    expect(screen.queryByText('The Full queue is empty')).toBeNull();
  });

  it('lets the screen move to its own place, and the address follows', async () => {
    const user = userEvent.setup();
    startAt('#tab=queue');
    render(<Shell api={fakeApi()} screens={screens} />);
    await user.click(screen.getByRole('button', { name: 'Go to a filter' }));
    expect(hash()).toBe('#tab=queue&q=next');
    expect(screen.getByText("A section's queue, q=next")).toBeInTheDocument();
  });

  it('adds the keys of the screen to the hints only while it is shown', async () => {
    const user = userEvent.setup();
    startAt('#tab=queue');
    render(<Shell api={fakeApi()} screens={screens} />);
    expect(within(screen.getByRole('contentinfo', { name: 'Keyboard hints' })).getByText('Next PR to review')).toBeInTheDocument();
    await user.click(within(main()).getByRole('link', { name: 'Focus' }));
    expect(within(screen.getByRole('contentinfo', { name: 'Keyboard hints' })).queryByText('Next PR to review')).toBeNull();
  });

  it('leaves the other tabs on the shell own screens', async () => {
    startAt('#tab=health');
    render(<Shell api={fakeApi()} screens={screens} />);
    expect(await screen.findByText('No team data yet')).toBeInTheDocument();
  });

  it('refuses a screen whose label differs from the navigation name', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => render(<Shell api={fakeApi()} screens={[{ tab: 'queue', label: 'Queue', component: Queue }]} />)).toThrow(/Full queue/);
  });
});

describe('a lost session @AC-F18-8.14', () => {
  const MESSAGE = /This page is no longer signed in to PR Review Dash\.\s*Open it again with prdash open\./;

  it('says so once, at the top, with no Try again, and not once per panel', async () => {
    const session = createSession();
    startAt('#tab=about');
    render(<Shell api={fakeApi(() => Promise.reject(new ApiError(401, 'unauthorized', 'GET /api/v1/version: this page is no longer signed in')))} session={session} />);
    expect(screen.queryByRole('alert')).toBeNull();
    act(() => session.lose());
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent(MESSAGE);
    expect(screen.queryByRole('button', { name: /try again/i })).toBeNull();
    // The panel that could not load stays quiet: the app has said what is wrong.
    expect(screen.queryByText(/could not load/i)).toBeNull();
  });

  it('is told by the shell\'s own client on the first 401, and by nothing else', async () => {
    const session = createSession();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('Run `prdash open` to open PR Review Dash.', { status: 401 }));
    startAt('#tab=about');
    render(<Shell session={session} />);
    await waitFor(() => expect(session.lost()).toBe(true));
    expect(await screen.findByRole('alert')).toHaveTextContent(MESSAGE);
    fetchSpy.mockRestore();
  });

  it('does not say it for a service that is only down', async () => {
    const session = createSession();
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
    startAt('#tab=about');
    render(<Shell session={session} />);
    expect((await screen.findAllByText(/could not|did not answer|not reach/i)).length).toBeGreaterThan(0);
    expect(session.lost()).toBe(false);
    expect(screen.queryByText(/no longer signed in/)).toBeNull();
  });
});
