// @vitest-environment jsdom
import './test-setup.js';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError, LIVE_KEY_CRITERIA, LIVE_KEY_PULL_REQUESTS } from '@prdash/shared';
import { describe, expect, it } from 'vitest';
import { CriteriaPanel, type CriteriaLive } from './CriteriaPanel.js';
import { BROKEN, CRITERIA, QUIET, fakeCriteriaApi } from './criteria-fixtures.js';

// F17 T019 (AC-F17-1.1): the criteria panel. Fictional data; the service is faked at the two read routes.

const row = (name: string) => screen.findByRole('listitem', { name });

function liveChannel() {
  const listeners = new Set<(keys: readonly string[]) => void>();
  const subscribe: CriteriaLive = (l) => {
    listeners.add(l);
    return () => void listeners.delete(l);
  };
  return { subscribe, say: (...keys: string[]) => act(() => listeners.forEach((l) => l(keys))), count: () => listeners.size };
}

describe('the list', () => {
  it('groups the criteria and gives each its state, version and where it comes from', async () => {
    render(<CriteriaPanel api={fakeCriteriaApi()} />);
    const mine = within(await row('Waiting on me'));
    expect(mine.getByText('Version 2, Built in')).toBeInTheDocument();
    expect(mine.getByText('On')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Views' })).getAllByRole('listitem')).toHaveLength(3);
    expect(within(screen.getByRole('list', { name: 'Custom' })).getByText('Version 4, Global')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Urgency' })).getByText('Version 3, Repo gh:github.com/acme/api')).toBeInTheDocument();
  });

  it('says a criterion that is turned off is off', async () => {
    render(<CriteriaPanel api={fakeCriteriaApi()} />);
    expect(within(await row('Past p75 wait')).getByText('Off')).toBeInTheDocument();
  });

  it('lists a platform view locked and read only', async () => {
    render(<CriteriaPanel api={fakeCriteriaApi()} />);
    const github = within(await row('GitHub'));
    expect(github.getByText('Locked, read only')).toBeInTheDocument();
    expect(within(await row('Waiting on me')).queryByText('Locked, read only')).not.toBeInTheDocument();
  });

  it('lists the floors, each locked', async () => {
    render(<CriteriaPanel api={fakeCriteriaApi()} />);
    await row('Waiting on me');
    const floors = within(screen.getByRole('list', { name: 'Floors' }));
    expect(floors.getByText('AI findings never make a PR lower risk or part of a fast path.')).toBeInTheDocument();
    expect(floors.getAllByText('Locked, read only')).toHaveLength(2);
  });

  it('says why a stored criterion that does not validate is off', async () => {
    render(<CriteriaPanel api={fakeCriteriaApi({ criteria: BROKEN })} />);
    const small = within(await row('Small docs PRs'));
    expect(small.getByText('Turned off, does not validate')).toBeInTheDocument();
    expect(small.getByText('reads a fact that does not exist: size.linez')).toBeInTheDocument();
  });
});

describe('a criterion that matches nothing', () => {
  it('says when it last matched, and only for the one that has not for 30 days', async () => {
    render(<CriteriaPanel api={fakeCriteriaApi({ criteria: QUIET })} />);
    const small = within(await row('Small docs PRs'));
    expect(small.getByText(/Matches nothing: it last matched on 2026-11-06, 30 days or more ago/)).toBeInTheDocument();
    expect(within(await row('Waiting on me')).queryByText(/Matches nothing/)).not.toBeInTheDocument();
  });

  it('does not say it of one that is turned off', async () => {
    const criteria = QUIET.map((c) => (c.criterion.id === 'view.custom.small-docs' ? { ...c, criterion: { ...c.criterion, enabled: false } } : c));
    render(<CriteriaPanel api={fakeCriteriaApi({ criteria })} />);
    expect(within(await row('Small docs PRs')).queryByText(/Matches nothing/)).not.toBeInTheDocument();
  });
});

describe('the states', () => {
  it('says it is loading', () => {
    render(<CriteriaPanel api={fakeCriteriaApi({ never: true })} />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading criteria');
  });

  it('says nothing is there yet, and still lists the floors', async () => {
    render(<CriteriaPanel api={fakeCriteriaApi({ criteria: [] })} />);
    expect(await screen.findByText('No criteria yet')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Floors' })).toBeInTheDocument();
  });

  it('says it could not load, and tries again', async () => {
    render(<CriteriaPanel api={fakeCriteriaApi({ fail: new ApiError(500, 'internal', 'The service had a problem.') })} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the criteria');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await row('Waiting on me')).toBeInTheDocument();
  });
});

describe('a change to the criteria', () => {
  it('reads the list again in place, with the old one on screen meanwhile', async () => {
    const api = fakeCriteriaApi();
    const live = liveChannel();
    render(<CriteriaPanel api={api} live={live.subscribe} />);
    await row('Waiting on me');
    api.set(CRITERIA.map((c) => (c.criterion.id === 'view.waiting-on-me' ? { ...c, criterion: { ...c.criterion, version: 3, label: 'Waiting on me now' } } : c)));
    live.say(LIVE_KEY_CRITERIA);
    expect(await row('Waiting on me now')).toBeInTheDocument();
    expect(screen.queryByText('Loading criteria')).not.toBeInTheDocument();
  });

  it('ignores another key, keeps the list when the new read fails, and stops listening when it goes', async () => {
    const api = fakeCriteriaApi();
    const live = liveChannel();
    const view = render(<CriteriaPanel api={api} live={live.subscribe} />);
    await row('Waiting on me');
    const reads = api.reads;
    live.say(LIVE_KEY_PULL_REQUESTS);
    await new Promise((r) => setTimeout(r, 20));
    expect(api.reads).toBe(reads);
    const real = api.criteria;
    api.criteria = () => Promise.reject(new Error('down'));
    live.say(LIVE_KEY_CRITERIA);
    await waitFor(() => expect(api.reads).toBe(reads));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('listitem', { name: 'Waiting on me' })).toBeInTheDocument();
    api.criteria = real;
    view.unmount();
    expect(live.count()).toBe(0);
  });
});
