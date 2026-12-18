// @vitest-environment jsdom
import './test-setup.js';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError, type ApiClient, type DataStateResponse } from '@prdash/shared';
import { describe, expect, it, vi } from 'vitest';
import { NoData } from './NoData.js';
import { useDataState, type DataStateLive } from './useDataState.js';

// F18 T037 (AC-F18-8.1, 8.5, 8.7): the component draws the words of the table, runs the button it was given, and the hook reads the
// state once, again on the service's say-so, and keeps the last answer through a blip.

const none: DataStateResponse = { phase: 'no-source', sources: [], openPrs: null };
const ready: DataStateResponse = { phase: 'ready', sources: [{ sourceId: 'gh:a', displayName: 'Contoso', state: 'synced', credential: 'ok' }], openPrs: 4 };

describe('NoData', () => {
  it('offers Settings as the main action and sample data beside it, and runs the one clicked @AC-F18-8.1', async () => {
    const onAction = vi.fn();
    render(<NoData read={{ state: 'ready', data: none }} view="queue" canSample onAction={onAction} />);
    expect(screen.getByRole('status')).toHaveTextContent('No source yet');
    await userEvent.click(screen.getByRole('button', { name: 'Try with sample data' }));
    await userEvent.click(screen.getByRole('button', { name: 'Open Settings, Sources' }));
    expect(onAction.mock.calls).toEqual([['try-sample'], ['open-sources']]);
  });

  it('does not offer sample data unless the screen can @AC-F18-8.9', () => {
    render(<NoData read={{ state: 'ready', data: none }} view="queue" onAction={() => undefined} />);
    expect(screen.queryByRole('button', { name: 'Try with sample data' })).toBeNull();
  });

  it('is busy while the state is unknown, and an alert with Try again when it could not be read @AC-F18-8.7', async () => {
    const onAction = vi.fn();
    const { rerender } = render(<NoData read={{ state: 'loading' }} view="focus" onAction={onAction} />);
    expect(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true');
    rerender(<NoData read={{ state: 'failed', message: 'The service did not answer.' }} view="focus" onAction={onAction} />);
    expect(screen.getByRole('alert')).toHaveTextContent('The service did not answer.');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onAction).toHaveBeenCalledWith('retry');
  });

  it('says a filter hid the rows, with the count, and offers to clear it @AC-F18-8.5', () => {
    render(<NoData read={{ state: 'ready', data: ready }} view="queue" facts={{ total: 2, filteredOut: 2, filters: 'Source: GitHub' }} onAction={() => undefined} />);
    expect(screen.getByText('No pull requests match Source: GitHub')).toBeInTheDocument();
    expect(screen.getByText('2 pull requests are hidden by your filters.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeInTheDocument();
  });
});

const fakeApi = (...answers: (DataStateResponse | Error)[]): { api: ApiClient; calls: () => number } => {
  let n = 0;
  const dataState = vi.fn(() => {
    const a = answers[Math.min(n, answers.length - 1)] as DataStateResponse | Error;
    n += 1;
    return a instanceof Error ? Promise.reject(a) : Promise.resolve(a);
  });
  return { api: { dataState } as unknown as ApiClient, calls: () => dataState.mock.calls.length };
};

function Probe({ api, live }: { api: ApiClient; live?: DataStateLive }) {
  const { read, retry } = useDataState(api, live);
  return (
    <div>
      <p>{read.state === 'ready' ? `phase ${read.data.phase}` : read.state === 'failed' ? `failed: ${read.message}` : 'loading'}</p>
      <button type="button" onClick={retry}>
        retry
      </button>
    </div>
  );
}

describe('useDataState', () => {
  it('is loading, then ready, and reads once @AC-F18-8.7', async () => {
    const { api, calls } = fakeApi(none);
    render(<Probe api={api} />);
    expect(screen.getByText('loading')).toBeInTheDocument();
    expect(await screen.findByText('phase no-source')).toBeInTheDocument();
    expect(calls()).toBe(1);
  });

  it('says why a first read failed, and Try again reads again @AC-F18-8.7', async () => {
    const { api } = fakeApi(new ApiError(500, 'boom', 'The service is down.'), ready);
    render(<Probe api={api} />);
    expect(await screen.findByText('failed: The service is down.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'retry' }));
    expect(await screen.findByText('phase ready')).toBeInTheDocument();
  });

  it('reads again when the service says the sync status changed, and keeps the last answer through a failed re-read @AC-F18-8.6', async () => {
    let fire: (keys: string[]) => void = () => undefined;
    const live: DataStateLive = (listener) => {
      fire = listener;
      return () => undefined;
    };
    const { api, calls } = fakeApi({ ...none, phase: 'first-sync' }, ready, new Error('network'));
    render(<Probe api={api} live={live} />);
    expect(await screen.findByText('phase first-sync')).toBeInTheDocument();
    act(() => fire(['directory']));
    expect(calls()).toBe(1);
    act(() => fire(['sync.status']));
    expect(await screen.findByText('phase ready')).toBeInTheDocument();
    act(() => fire(['pull-requests']));
    await waitFor(() => expect(calls()).toBe(3));
    expect(screen.getByText('phase ready')).toBeInTheDocument();
  });
});
