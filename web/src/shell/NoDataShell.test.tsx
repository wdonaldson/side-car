// @vitest-environment jsdom
import './test-setup.js';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ApiClient, DataStateResponse } from '@prdash/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SampleStore } from './app/sample-mode.js';
import { Shell } from './Shell.js';

// F18 T038 (AC-F18-8.2, 8.3, 8.7, 8.9): the shell reads the data state once and every empty screen says what it says, through the one
// component. Focus and Team health no longer say "no source" when a source is connected (#677).

const store = (): SampleStore => {
  let v: string | null = null;
  return { getItem: () => v, setItem: (_k, x) => void (v = x), removeItem: () => void (v = null) };
};
const sampleApi = {} as unknown as ApiClient;
const source = { sourceId: 'gh:a', displayName: 'Contoso', state: 'synced', credential: 'ok' } as const;
const api = (data: DataStateResponse | Error, extra: Partial<ApiClient> = {}): ApiClient =>
  ({
    version: () => Promise.resolve({}),
    sources: () => Promise.resolve({ sources: data instanceof Error ? [] : data.sources }),
    dataState: () => (data instanceof Error ? Promise.reject(data) : Promise.resolve(data)),
    ...extra,
  }) as unknown as ApiClient;
const at = (hash: string) => window.history.replaceState(null, '', `/${hash}`);
const shell = (a: ApiClient, s = store()) => render(<Shell api={a} sample={{ store: s, sampleApi, pollMs: 60_000 }} />);

beforeEach(() => at(''));

describe('what an empty screen says @AC-F18-8.7', () => {
  it('Focus says it is not built yet, whatever the sources are, and never that no source is connected @AC-F18-8.2', async () => {
    shell(api({ phase: 'ready', sources: [source], openPrs: 4 }));
    expect(await screen.findByText('Focus arrives soon')).toBeInTheDocument();
    expect(screen.queryByText(/source is connected/i)).toBeNull();
    expect(screen.getByRole('button', { name: 'Open Full queue' })).toBeInTheDocument();
  });

  it('Team health says it has no data when a source is connected, not that there is no source @AC-F18-8.2', async () => {
    at('#tab=health');
    shell(api({ phase: 'ready', sources: [source], openPrs: 4 }));
    expect(await screen.findByText('No team data yet')).toBeInTheDocument();
    expect(screen.queryByText('No source yet')).toBeNull();
  });

  it('with no source says so and offers Settings and sample data; the second enters sample data @AC-F18-8.9', async () => {
    at('#tab=health');
    const s = store();
    shell(api({ phase: 'no-source', sources: [], openPrs: null }), s);
    expect(await screen.findByText('No source yet')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try with sample data' }));
    expect(s.getItem('prdash.sample')).toBe('1');
    expect(screen.getByText('Made-up pull requests. Nothing here is real or saved.')).toBeInTheDocument();
    // In sample data the screen never says "no source".
    expect(screen.queryByText('No source yet')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Try with sample data' })).toBeNull();
  });

  it('Open Settings, Sources goes to Settings @AC-F18-8.1', async () => {
    at('#tab=health');
    shell(api({ phase: 'no-source', sources: [], openPrs: null }));
    await userEvent.click(await screen.findByRole('button', { name: 'Open Settings, Sources' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
  });

  it('names the source being read on the first sync, with no source sentence @AC-F18-8.3', async () => {
    at('#tab=health');
    shell(api({ phase: 'first-sync', sources: [{ ...source, state: 'syncing', credential: 'unknown' }], openPrs: null }));
    expect(await screen.findByText('Reading your pull requests from Contoso')).toBeInTheDocument();
    expect(screen.queryByText(/no source/i)).toBeNull();
  });

  it('Try again after a failed source runs Sync now @AC-F18-8.4', async () => {
    at('#tab=health');
    const syncNow = vi.fn(() => Promise.resolve({ sources: [] }));
    shell(api({ phase: 'problem', sources: [{ ...source, state: 'failed', reason: 'platform unreachable' }], openPrs: null }, { syncNow }));
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(syncNow).toHaveBeenCalledTimes(1);
  });

  it('says why when the state could not be read, and Try again reads it again @AC-F18-8.7', async () => {
    at('#tab=health');
    let n = 0;
    const read = api({ phase: 'ready', sources: [source], openPrs: 1 });
    read.dataState = () => (++n === 1 ? Promise.reject(new Error('down')) : Promise.resolve({ phase: 'ready', sources: [source], openPrs: 1 }));
    shell(read);
    expect(await screen.findByText('Could not tell why this is empty')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No team data yet')).toBeInTheDocument();
  });
});
