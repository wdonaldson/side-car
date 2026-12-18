// @vitest-environment jsdom
import './test-setup.js';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ApiClient, ScreenProps } from '@prdash/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SAMPLE_KEY, readSample, writeSample, type SampleStore } from './app/sample-mode.js';
import { Shell } from './Shell.js';

// F18 story 8 (AC-F18-8.10, 8.12, 8.13): sample data is a choice of this tab, labelled on every screen, read through its own client
// (never the real one), and left on one click or when a source appears.

const memoryStore = (initial?: string): SampleStore & { value: () => string | null } => {
  let v: string | null = initial ?? null;
  return { getItem: () => v, setItem: (_k, x) => void (v = x), removeItem: () => void (v = null), value: () => v };
};
const real = (sources: () => Promise<{ sources: unknown[] }>): ApiClient => ({ version: () => Promise.resolve({}), dataState: () => Promise.resolve({ phase: 'ready', sources: [], openPrs: 0 }), sources }) as unknown as ApiClient;
const sampleApi = { name: 'sample' } as unknown as ApiClient;
const realOf = { name: 'real' };

const seen: string[] = [];
const Probe = (p: ScreenProps) => {
  seen.push((p.api as unknown as { name?: string }).name ?? 'real-client');
  return <p>probe sample={String(p.sample?.on)}</p>;
};
const screens = [{ tab: 'focus' as const, label: 'Focus', component: Probe }];

beforeEach(() => {
  seen.length = 0;
  window.history.replaceState(null, '', '/');
});
afterEach(() => vi.restoreAllMocks());

describe('the choice is kept in the tab @AC-F18-8.10', () => {
  it('reads and writes session storage, and survives a blocked store', () => {
    const s = memoryStore();
    expect(readSample(s)).toBe(false);
    writeSample(s, true);
    expect(s.value()).toBe('1');
    expect(readSample(s)).toBe(true);
    writeSample(s, false);
    expect(readSample(s)).toBe(false);
    const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => { throw new Error('blocked'); } };
    expect(readSample(blocked)).toBe(false);
    expect(() => writeSample(blocked, true)).not.toThrow();
    expect(SAMPLE_KEY).toBe('prdash.sample');
  });
});

describe('the shell in sample data', () => {
  it('labels every screen, gives the data screens the sample client and the title a prefix @AC-F18-8.10', async () => {
    const api = real(() => Promise.resolve({ sources: [] }));
    Object.assign(api, realOf);
    render(<Shell api={api} screens={screens} sample={{ store: memoryStore('1'), sampleApi, pollMs: 60_000 }} />);
    expect(screen.getByRole('status')).toHaveTextContent('Made-up pull requests. Nothing here is real or saved.');
    expect(screen.getByText('probe sample=true')).toBeInTheDocument();
    expect(seen.every((n) => n === 'sample')).toBe(true);
    expect(document.title).toMatch(/^Sample data: /);
    // The top bar carries the same tag, in place of the Synced chip (which is about real sources).
    expect(screen.getAllByText('Sample data').length).toBeGreaterThanOrEqual(2);
  });

  it('shows no label and gives the real client when sample data is off', () => {
    const api = real(() => Promise.resolve({ sources: [] }));
    Object.assign(api, realOf);
    render(<Shell api={api} screens={screens} sample={{ store: memoryStore(), sampleApi, pollMs: 60_000 }} />);
    expect(screen.queryByText('Made-up pull requests. Nothing here is real or saved.')).toBeNull();
    expect(screen.getByText('probe sample=false')).toBeInTheDocument();
    expect(seen.every((n) => n === 'real')).toBe(true);
    expect(document.title).not.toMatch(/^Sample data/);
  });

  it('leaves in one click, and Connect a source leaves and opens Settings @AC-F18-8.13', async () => {
    const store = memoryStore('1');
    const user = userEvent.setup();
    const api = real(() => Promise.resolve({ sources: [] }));
    const { unmount } = render(<Shell api={api} screens={screens} sample={{ store, sampleApi, pollMs: 60_000 }} />);
    await user.click(screen.getByRole('button', { name: 'Leave sample data' }));
    expect(store.value()).toBeNull();
    expect(screen.queryByText('Made-up pull requests. Nothing here is real or saved.')).toBeNull();
    unmount();
    store.setItem(SAMPLE_KEY, '1');
    render(<Shell api={api} screens={screens} sample={{ store, sampleApi, pollMs: 60_000 }} />);
    await user.click(screen.getByRole('button', { name: 'Connect a source' }));
    expect(store.value()).toBeNull();
    expect(window.location.hash).toContain('tab=settings');
  });

  it('ends when a source is connected, here or in another tab @AC-F18-8.12', async () => {
    const store = memoryStore('1');
    let sources: unknown[] = [];
    const api = real(() => Promise.resolve({ sources }));
    render(<Shell api={api} screens={screens} sample={{ store, sampleApi, pollMs: 20 }} />);
    expect(screen.getByText('probe sample=true')).toBeInTheDocument();
    sources = [{ id: 'gh:x' }];
    await waitFor(() => expect(screen.getByText('probe sample=false')).toBeInTheDocument());
    expect(store.value()).toBeNull();
  });

  it('goes on in sample data when the real sources cannot be read (unknown is not "none")', async () => {
    const api = real(() => Promise.reject(new Error('offline')));
    render(<Shell api={api} screens={screens} sample={{ store: memoryStore('1'), sampleApi, pollMs: 20 }} />);
    await new Promise((r) => setTimeout(r, 80));
    expect(screen.getByText('probe sample=true')).toBeInTheDocument();
  });
});

describe('the sample client @AC-F18-8.12', () => {
  it('reads from /sample and leaves sample data when the service says it ended', async () => {
    const { createSampleClient } = await import('./app/sample-mode.js');
    const urls: string[] = [];
    const ended = vi.fn();
    vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
      urls.push(String(input));
      return Promise.resolve(new Response(JSON.stringify({ error: 'sample-ended' }), { status: 409, headers: { 'content-type': 'application/json' } }));
    });
    const client = createSampleClient(ended);
    await client.queue({}).catch(() => undefined);
    vi.unstubAllGlobals();
    expect(urls[0]).toContain('/sample/api/v1/queue');
    expect(ended).toHaveBeenCalledTimes(1);
  });
});
