import type { DataStateResponse, DataStateSource } from '@prdash/shared';
import { describe, expect, it } from 'vitest';
import { noDataWords, type NoDataInput } from './no-data.js';

// F18 T037 (AC-F18-8.1, 8.4, 8.5, 8.7): what an empty screen says, from the data state and the facts only the view knows. One table of
// words, so no screen writes its own "no source" sentence, and unknown is never worded as a number or as "nothing".

const NOW = Date.UTC(2026, 11, 16, 14, 0);
const src = (over: Partial<DataStateSource> = {}): DataStateSource => ({ sourceId: 'gh:a', displayName: 'Contoso', state: 'synced', credential: 'ok', ...over });
const data = (over: Partial<DataStateResponse> = {}): DataStateResponse => ({ phase: 'ready', sources: [src()], openPrs: 4, ...over });
const words = (over: Partial<NoDataInput> = {}) => noDataWords({ read: { state: 'ready', data: data() }, view: 'focus', facts: {}, now: NOW, ...over });

describe('the state of an empty screen', () => {
  it('says the screen is not built yet, whatever the sources say, and offers the Full queue @AC-F18-8.5', () => {
    const w = words({ read: { state: 'ready', data: data({ phase: 'no-source', sources: [], openPrs: null }) }, facts: { planned: true } });
    expect(w).toMatchObject({ kind: 'planned', title: 'Focus arrives soon', action: { id: 'open-queue', label: 'Open Full queue' } });
    expect(JSON.stringify(w)).not.toMatch(/source is connected/i);
  });

  it('says there is no source yet, and offers Settings and, when the screen can, sample data @AC-F18-8.1', () => {
    const w = words({ read: { state: 'ready', data: data({ phase: 'no-source', sources: [], openPrs: null }) }, canSample: true });
    expect(w).toMatchObject({ kind: 'no-source', action: { id: 'open-sources', label: 'Open Settings, Sources' }, secondary: { id: 'try-sample', label: 'Try with sample data' } });
    expect(words({ read: { state: 'ready', data: data({ phase: 'no-source', sources: [], openPrs: null }) } }).secondary).toBeUndefined();
  });

  it('says it is reading the first sync, by name, with no action, and never says no source @AC-F18-8.3', () => {
    const w = words({ read: { state: 'ready', data: data({ phase: 'first-sync', openPrs: null, sources: [src({ state: 'syncing', credential: 'unknown' }), src({ sourceId: 'ado:b', displayName: 'Fabrikam', state: 'never', credential: 'unknown' })] }) } });
    expect(w).toMatchObject({ kind: 'first-sync', title: 'Reading your pull requests from Contoso and Fabrikam' });
    expect(w.action).toBeUndefined();
    expect(JSON.stringify(w)).not.toMatch(/no source|not connected/i);
  });

  it('names the source that cannot be read and why: a refused credential @AC-F18-8.4', () => {
    const w = words({ read: { state: 'ready', data: data({ phase: 'problem', openPrs: null, sources: [src({ state: 'failed', credential: 'refused', reason: 'credential rejected' })] }) } });
    expect(w).toMatchObject({ kind: 'problem', title: "Couldn't read Contoso: the credential was refused", action: { id: 'open-credentials', label: 'Open Credentials' } });
  });

  it('a credential the app cannot read says so, and any other failure offers Try again @AC-F18-8.4', () => {
    const missing = words({ read: { state: 'ready', data: data({ phase: 'problem', openPrs: null, sources: [src({ state: 'failed', credential: 'missing' })] }) } });
    expect(missing).toMatchObject({ title: "Couldn't read Contoso: the credential cannot be read here", action: { id: 'open-credentials' } });
    const other = words({ read: { state: 'ready', data: data({ phase: 'problem', openPrs: null, sources: [src({ state: 'failed', reason: 'platform unreachable' })] }) } });
    expect(other).toMatchObject({ title: "Couldn't read Contoso", hint: expect.stringMatching(/platform unreachable/i) as string, action: { id: 'sync-now', label: 'Try again' } });
  });

  it('a source paused on a limit says when it tries again, at the local time @AC-F18-8.4', () => {
    const w = words({ read: { state: 'ready', data: data({ phase: 'problem', openPrs: null, sources: [src({ state: 'partial', reason: 'rate-limited', resumeAt: NOW + 5 * 60_000 })] }) } });
    expect(w).toMatchObject({ kind: 'problem', title: 'Contoso is limiting requests' });
    expect(w.hint).toMatch(/try again (in 5 minutes|at )/i);
  });

  it('with data cached, a problem does not hide what the view says: nothing matches the filter @AC-F18-8.4', () => {
    const w = words({ read: { state: 'ready', data: data({ phase: 'problem', sources: [src({ state: 'failed', credential: 'refused' })], openPrs: 6 }) }, facts: { total: 6, filteredOut: 6, filters: 'Source: GitHub' } });
    expect(w).toMatchObject({ kind: 'filtered', title: 'No pull requests match Source: GitHub', action: { id: 'clear-filters', label: 'Clear filters' } });
  });

  it('says what a filter hid, with the count in the right number @AC-F18-8.5', () => {
    expect(words({ view: 'queue', facts: { total: 1, filteredOut: 1, filters: 'Reviewer: you' } }).hint).toBe('1 pull request is hidden by your filters.');
    expect(words({ view: 'queue', facts: { total: 3, filteredOut: 3, filters: 'Reviewer: you' } }).hint).toBe('3 pull requests are hidden by your filters.');
  });

  it('when ready and nothing waits, says so and how many are open, or nothing about the count when unknown @AC-F18-8.5', () => {
    expect(words({ facts: { openInSources: 4 } })).toMatchObject({ kind: 'empty', title: 'Nothing waiting on you', hint: '4 open pull requests in your sources.', action: { id: 'open-queue', label: 'Show all open' } });
    expect(words({ facts: { openInSources: 1 } }).hint).toBe('1 open pull request in your sources.');
    expect(words({ read: { state: 'ready', data: data({ openPrs: null }) } }).hint).not.toMatch(/\d/);
  });

  it('says the other views plainly, without a no-source sentence @AC-F18-8.7', () => {
    expect(words({ view: 'queue', facts: { total: 0 }, read: { state: 'ready', data: data({ openPrs: 0 }) } })).toMatchObject({ kind: 'empty', title: 'No open pull requests' });
    expect(words({ view: 'history' })).toMatchObject({ kind: 'empty', title: 'No history yet' });
    expect(words({ view: 'health', facts: { historyDays: 1, neededDays: 14 } })).toMatchObject({ kind: 'history', title: 'Team health needs 2 weeks of history', hint: 'You have 1 day so far.' });
    expect(words({ view: 'health', facts: { historyDays: 20, neededDays: 14 } })).toMatchObject({ kind: 'empty', title: 'No team data yet' });
    expect(words({ view: 'health', facts: { historyDays: 0, neededDays: 14 } }).hint).toBe('You have no history yet.');
  });

  it('a queue view with nothing in it names the view, says what it is for, and offers Show all open with the count @AC-F18-8.5', () => {
    const w = words({ view: 'queue', facts: { total: 0, viewLabel: 'Waiting on me', viewHint: 'Pull requests that need your review.', showAll: 7 } });
    expect(w).toMatchObject({ kind: 'empty', title: 'No pull requests in Waiting on me', hint: 'Pull requests that need your review.', action: { id: 'show-all', label: 'Show all open (7)' } });
    expect(words({ view: 'queue', facts: { total: 0, viewLabel: 'Waiting on me', showAll: null } }).action).toMatchObject({ label: 'Show all open' });
    expect(words({ view: 'queue', facts: { total: 0, viewLabel: 'All open' } }).action).toBeUndefined();
  });

  it('names what the view lists, for a filter and for a history that is empty @AC-F18-8.5', () => {
    const f = words({ view: 'history', facts: { total: 5, filteredOut: 5, filters: 'Outcome: merged', noun: 'closed PR' } });
    expect(f).toMatchObject({ kind: 'filtered', title: 'No closed PRs match Outcome: merged', hint: '5 closed PRs are hidden by your filters.' });
    expect(words({ view: 'history', facts: { viewHint: 'History fills as you work on PRs.' } })).toMatchObject({ kind: 'empty', title: 'No history yet', hint: 'History fills as you work on PRs.' });
  });

  it('the Identity panel sits in Settings, beside Sources and Credentials, so it offers no way to Settings or to sample data @AC-F18-8.7', () => {
    const none = { read: { state: 'ready', data: data({ phase: 'no-source', sources: [], openPrs: null }) }, view: 'identity', canSample: true } as const;
    const w = words(none);
    expect(w).toMatchObject({ kind: 'no-source', title: 'No source yet' });
    expect(w.action).toBeUndefined();
    expect(w.secondary).toBeUndefined();
    const refused = words({ ...none, read: { state: 'ready', data: data({ phase: 'problem', openPrs: null, sources: [src({ state: 'failed', credential: 'refused' })] }) } });
    expect(refused.action).toBeUndefined();
    const other = words({ ...none, read: { state: 'ready', data: data({ phase: 'problem', openPrs: null, sources: [src({ state: 'failed', reason: 'platform unreachable' })] }) } });
    expect(other.action).toMatchObject({ id: 'sync-now' });
  });

  it('in sample data never says no source, first sync or a problem, and still says what a filter did @AC-F18-8.10', () => {
    const real = data({ phase: 'no-source', sources: [], openPrs: null });
    expect(words({ read: { state: 'ready', data: real }, sample: true })).toMatchObject({ kind: 'empty', title: 'Nothing waiting on you' });
    expect(words({ read: { state: 'ready', data: real }, sample: true, facts: { total: 4, filteredOut: 4, filters: 'Source: Azure DevOps' } })).toMatchObject({ kind: 'filtered' });
    expect(words({ read: { state: 'loading' }, sample: true }).kind).toBe('empty');
  });

  it('is loading until the state is known, and an error with Try again when the read failed @AC-F18-8.7', () => {
    expect(words({ read: { state: 'loading' } })).toMatchObject({ kind: 'loading' });
    expect(words({ read: { state: 'failed', message: 'The service did not answer.' } })).toMatchObject({ kind: 'failed', title: 'Could not tell why this is empty', hint: 'The service did not answer.', action: { id: 'retry', label: 'Try again' } });
  });
});
