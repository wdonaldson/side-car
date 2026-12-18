// @vitest-environment jsdom
import './test-setup.js';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DataStateResponse } from '@prdash/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NoDataProvider, type NoDataSupport } from '../../ui/index.js';
import { ENTRIES, fakeHistoryApi } from './history-fixtures.js';
import { HistoryHarness as App } from './history-harness.js';

// History (F02 US7). The F02 spec is not pulled yet, so the AC ids are in the titles.
const setWidth = (w: number) => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: w });
  act(() => void window.dispatchEvent(new Event('resize')));
};
const startAt = (hash: string) => window.history.replaceState(null, '', `/${hash}`);
const hash = () => window.location.hash;
const cards = () => within(screen.getByRole('listbox', { name: 'Closed pull requests' })).getAllByRole('option');
const count = () => screen.getByText(/closed PRs?$/, { selector: '.app-count' });
const field = (name: string) => screen.getByRole('combobox', { name });

beforeEach(() => {
  setWidth(1440);
  startAt('#tab=history');
  localStorage.clear();
});
afterEach(() => vi.restoreAllMocks());

describe('History list', () => {
  it('lists closed PRs in the order the service gives, with outcome, source, date and what I did @AC-F02-7.2', async () => {
    render(<App api={fakeHistoryApi()} />);
    await waitFor(() => expect(cards()).toHaveLength(ENTRIES.length));
    const first = cards()[0] as HTMLElement;
    expect(first).toHaveTextContent('Add saved filters to the queue view');
    expect(first).toHaveTextContent('contoso/web-app #96');
    expect(first).toHaveTextContent('Merged');
    expect(first).toHaveTextContent('GitHub');
    expect(first).toHaveTextContent('You: Commented 2 times, Approved');
    expect(cards()[1]).toHaveTextContent('Completed');
    expect(cards()[1]).toHaveTextContent('Azure DevOps');
    expect(cards()[3]).toHaveTextContent('Abandoned');
    expect(count()).toHaveTextContent('4 closed PRs');
  });

  it('asks the service for the filters, keeps them in the address, and clears them @AC-F02-7.2', async () => {
    const api = fakeHistoryApi();
    const user = userEvent.setup();
    render(<App api={api} />);
    await waitFor(() => expect(cards()).toHaveLength(4));
    await user.selectOptions(field('Outcome'), 'merged');
    await waitFor(() => expect(cards()).toHaveLength(2));
    expect(hash()).toBe('#tab=history&outcome=merged');
    expect(api.calls.at(-1)).toMatchObject({ outcome: 'merged', limit: '200' });
    await user.selectOptions(field('Source'), 'ado');
    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(count()).toHaveTextContent('1 of 4 closed PRs');
    await user.selectOptions(field('Repo'), 'contoso-ops/data-platform');
    await user.selectOptions(field('Closed'), '30');
    await waitFor(() => expect(api.calls.at(-1)).toMatchObject({ source: 'ado', repo: 'contoso-ops/data-platform' }));
    expect(Number(api.calls.at(-1)?.since)).toBeGreaterThan(Date.now() - 31 * 86_400_000);
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(cards()).toHaveLength(4));
    expect(hash()).toBe('#tab=history');
    expect(field('Outcome')).toHaveValue('');
  });

  it('filters by a custom range of days: the dates go in the address, and the service is asked for whole days @AC-F02-7.2', async () => {
    const api = fakeHistoryApi();
    const user = userEvent.setup();
    render(<App api={api} />);
    await waitFor(() => expect(cards()).toHaveLength(4));
    expect(screen.queryByLabelText('From')).toBeNull();
    await user.selectOptions(field('Closed'), 'range');
    expect(hash()).toBe('#tab=history&days=range');
    await user.type(screen.getByLabelText('From'), '2026-12-01');
    await user.type(screen.getByLabelText('To'), '2026-12-10');
    await waitFor(() => expect(hash()).toBe('#tab=history&days=range&from=2026-12-01&to=2026-12-10'));
    await waitFor(() => expect(api.calls.at(-1)).toMatchObject({ since: String(new Date(2026, 11, 1).getTime()), until: String(new Date(2026, 11, 11).getTime()) }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('opens a range from the address, and a preset replaces it (the dates are dropped) @AC-F02-7.2', async () => {
    startAt('#tab=history&days=range&from=2026-12-01&to=2026-12-31');
    const api = fakeHistoryApi();
    const user = userEvent.setup();
    render(<App api={api} />);
    await waitFor(() => expect(cards()).toHaveLength(4));
    expect(field('Closed')).toHaveValue('range');
    expect(screen.getByLabelText('From')).toHaveValue('2026-12-01');
    expect(screen.getByLabelText('To')).toHaveValue('2026-12-31');
    await user.selectOptions(field('Closed'), '7');
    await waitFor(() => expect(hash()).toBe('#tab=history&days=7'));
    expect(screen.queryByLabelText('From')).toBeNull();
    expect(api.calls.at(-1)?.until).toBeUndefined();
    expect(Number(api.calls.at(-1)?.since)).toBeGreaterThan(Date.now() - 8 * 86_400_000);
  });

  it('refuses a from after the to: it says so, asks the service for nothing, and keeps the repo choices @AC-F02-7.2', async () => {
    startAt('#tab=history&days=range&from=2026-12-31&to=2026-12-01');
    const api = fakeHistoryApi();
    const user = userEvent.setup();
    render(<App api={api} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('From is after To. Put the dates in order.');
    expect(api.calls).toHaveLength(0);
    expect(screen.queryByRole('listbox', { name: 'Closed pull requests' })).toBeNull();
    expect(screen.getByLabelText('From')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('From')).toHaveAccessibleDescription('From is after To. Put the dates in order.');
    // Fixing the order asks again, and the list comes back.
    await user.clear(screen.getByLabelText('To'));
    await user.type(screen.getByLabelText('To'), '2026-12-31');
    await user.clear(screen.getByLabelText('From'));
    await user.type(screen.getByLabelText('From'), '2026-12-01');
    await waitFor(() => expect(cards()).toHaveLength(4));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(api.calls.at(-1)).toMatchObject({ since: String(new Date(2026, 11, 1).getTime()), until: String(new Date(2027, 0, 1).getTime()) });
  });

  it('says which range matched nothing, in words, and clears it @AC-F02-7.2', async () => {
    startAt('#tab=history&days=range&from=2020-01-01&to=2020-01-05');
    const user = userEvent.setup();
    render(<App api={fakeHistoryApi()} />);
    expect(await screen.findByText(/^No closed PRs match closed from 2020-01-01 to 2020-01-05/)).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Clear filters' })[0] as HTMLElement);
    await waitFor(() => expect(cards()).toHaveLength(4));
    expect(hash()).toBe('#tab=history');
  });

  it('opens with the filters of the address, so a copied link shows the same list @AC-F02-7.2', async () => {
    startAt('#tab=history&source=github&q=saved');
    const api = fakeHistoryApi();
    render(<App api={api} />);
    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(field('Source')).toHaveValue('github');
    expect(screen.getByRole('searchbox', { name: 'Search titles' })).toHaveValue('saved');
    expect(api.calls[0]).toMatchObject({ source: 'github', q: 'saved' });
  });

  it('searches the title after the typing pauses, not on every key @AC-F02-7.2', async () => {
    const api = fakeHistoryApi();
    const user = userEvent.setup();
    render(<App api={api} />);
    await waitFor(() => expect(cards()).toHaveLength(4));
    const before = api.calls.length;
    await user.type(screen.getByRole('searchbox', { name: 'Search titles' }), 'logging');
    expect(api.calls.length).toBe(before);
    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(api.calls.length).toBe(before + 1);
    expect(hash()).toBe('#tab=history&q=logging');
  });

  it('says no PR matches, and offers to clear, when filters leave nothing @AC-F02-7.2', async () => {
    startAt('#tab=history&q=zzz');
    const user = userEvent.setup();
    render(<App api={fakeHistoryApi()} />);
    expect(await screen.findByText('No closed PRs match "zzz"')).toBeInTheDocument();
    expect(screen.queryByText(/History fills as you work on PRs/)).toBeNull();
    await user.click(within(screen.getByText('No closed PRs match "zzz"').closest('div') as HTMLElement).getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(cards()).toHaveLength(4));
  });

  it('says History fills as I work on PRs when there is nothing yet, with no filter to clear @AC-F02-7.1', async () => {
    render(<App api={fakeHistoryApi({ entries: [] })} />);
    expect(await screen.findByText('No history yet')).toBeInTheDocument();
    expect(screen.getByText(/History fills as you work on PRs/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
  });

  it('says the load failed, changes nothing, and tries again @AC-F02-7.2', async () => {
    const user = userEvent.setup();
    render(<App api={fakeHistoryApi({ failHistory: true })} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load History');
    expect(screen.getByRole('alert')).toHaveTextContent('Nothing was changed.');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(cards()).toHaveLength(4));
  });
});

describe('a closed PR, read-only', () => {
  it('shows what I did, my comments and votes, and the AI findings as they were @AC-F02-7.2', async () => {
    const user = userEvent.setup();
    render(<App api={fakeHistoryApi()} />);
    await waitFor(() => expect(cards()).toHaveLength(4));
    await user.click(cards()[0] as HTMLElement);
    const detail = await screen.findByRole('article');
    expect(hash()).toContain('sel=');
    expect(within(detail).getByText('Closed: read-only')).toBeInTheDocument();
    expect(within(detail).getByRole('heading', { name: 'Add saved filters to the queue view' })).toBeInTheDocument();
    expect(within(detail).getByText('Should an empty filter name be rejected?')).toBeInTheDocument();
    expect(within(detail).getAllByText('src/queue/filters.ts:42', { selector: '.app-path' })).toHaveLength(2); // on my comment and on the finding
    expect(within(detail).getByRole('heading', { name: 'Your votes' })).toBeInTheDocument();
    expect(within(detail).getByText(/The AI review raised 1 finding\. AI is advisory/)).toBeInTheDocument();
    expect(within(detail).getByText('Filter names are not trimmed')).toBeInTheDocument();
    expect(within(detail).queryByRole('textbox')).toBeNull();
    expect(within(detail).queryByRole('button')).toBeNull();
    expect(within(detail).getByRole('link', { name: 'Open in GitHub' })).toHaveAttribute('href', 'https://github.com/contoso/web-app/pull/96');
  });

  it('always says what the AI did: none is not approval, not run, skipped with its reason @AC-F02-7.2', async () => {
    const user = userEvent.setup();
    render(<App api={fakeHistoryApi()} />);
    await waitFor(() => expect(cards()).toHaveLength(4));
    const texts: [number, RegExp][] = [
      [1, /No AI review was run on this PR\./],
      [2, /The AI review raised no findings\. That is not approval/],
      [3, /AI review skipped: Over the size limit\./],
    ];
    for (const [i, text] of texts) {
      await user.click(cards()[i] as HTMLElement);
      expect(await screen.findByText(text)).toBeInTheDocument();
    }
  });

  it('never makes a link of an address that is not https', async () => {
    const user = userEvent.setup();
    render(<App api={fakeHistoryApi()} />);
    await waitFor(() => expect(cards()).toHaveLength(4));
    await user.click(cards()[3] as HTMLElement);
    const detail = await screen.findByRole('article');
    expect(within(detail).queryByRole('link')).toBeNull();
  });

  it('says a PR is no longer in History when it was reopened or aged out, and goes back @AC-F02-7.3', async () => {
    startAt('#tab=history&sel=gh%3Agone');
    const user = userEvent.setup();
    setWidth(1024);
    render(<App api={fakeHistoryApi()} />);
    expect(await screen.findByText('This PR is no longer in History')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to History' }));
    await waitFor(() => expect(hash()).toBe('#tab=history'));
  });

  it('on a phone the PR is its own page with its title as the heading, and Back returns to the list @AC-F02-7.4', async () => {
    setWidth(390);
    const user = userEvent.setup();
    render(<App api={fakeHistoryApi()} />);
    await waitFor(() => expect(cards()).toHaveLength(4));
    await user.click(cards()[0] as HTMLElement);
    const detail = await screen.findByRole('article');
    expect(within(detail).getByRole('heading', { level: 1, name: 'Add saved filters to the queue view' })).toBeInTheDocument();
    await waitFor(() => expect(within(detail).getByRole('heading', { level: 1 })).toHaveFocus());
    await user.click(within(detail).getByRole('button', { name: 'Back to History' }));
    await waitFor(() => expect(screen.queryByRole('article')).toBeNull());
    expect(await screen.findByRole('heading', { level: 1, name: 'History' })).toBeInTheDocument();
  });

  it('beside the list the PR is a sub-heading and the list stays @AC-F02-7.4', async () => {
    const user = userEvent.setup();
    render(<App api={fakeHistoryApi()} />);
    await waitFor(() => expect(cards()).toHaveLength(4));
    expect(screen.getByText('Select a closed PR')).toBeInTheDocument();
    await user.click(cards()[0] as HTMLElement);
    const detail = await screen.findByRole('article');
    expect(within(detail).getByRole('heading', { level: 2, name: 'Add saved filters to the queue view' })).toBeInTheDocument();
    expect(cards()).toHaveLength(4);
  });
});

// F18 T038 (AC-F18-8.1, 8.2, 8.7): an empty History says why through the one component, from the data state the shell reads.
describe('an empty History says why @AC-F18-8.7', () => {
  const support = (data: DataStateResponse): NoDataSupport => ({ read: { state: 'ready', data }, sample: false, canSample: true, act: vi.fn() });

  it('with no source says so and offers sample data, not that History fills as I work @AC-F18-8.1', async () => {
    const s = support({ phase: 'no-source', sources: [], openPrs: null });
    render(
      <NoDataProvider value={s}>
        <App api={fakeHistoryApi({ entries: [] })} />
      </NoDataProvider>,
    );
    expect(await screen.findByText('No source yet')).toBeInTheDocument();
    expect(screen.queryByText(/History fills as you work/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Try with sample data' }));
    expect(s.act).toHaveBeenCalledWith('try-sample');
  });

  it('with a source connected says History fills as I work, never that no source is connected @AC-F18-8.2', async () => {
    render(
      <NoDataProvider value={support({ phase: 'ready', sources: [{ sourceId: 'gh:a', displayName: 'Contoso', state: 'synced', credential: 'ok' }], openPrs: 3 })}>
        <App api={fakeHistoryApi({ entries: [] })} />
      </NoDataProvider>,
    );
    expect(await screen.findByText('No history yet')).toBeInTheDocument();
    expect(screen.getByText(/History fills as you work on PRs/)).toBeInTheDocument();
    expect(screen.queryByText(/No source/i)).toBeNull();
  });
});
