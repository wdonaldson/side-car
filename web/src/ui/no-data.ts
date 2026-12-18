import { count, type DataStateResponse, type DataStateSource } from '@prdash/shared';

/**
 * What an empty screen says and offers (F18 story 8, plan D13 and D14): from the server's data state and the two or three facts only the
 * view knows. This table is the only place that words "why is this empty?"; a screen never writes its own "no source" sentence, because
 * it cannot know. Pure, so every state is tested without a screen. Unknown is never worded as a number or as "nothing".
 */
export type NoDataView = 'focus' | 'queue' | 'history' | 'health' | 'identity' | 'pr';

/** What the data state read is doing: `useDataState` gives exactly this. */
export type DataStateRead = { state: 'loading' } | { state: 'ready'; data: DataStateResponse } | { state: 'failed'; message: string };

/** The facts the view adds to the data state (plan D13). Every one is optional: a view says only what it knows. */
export interface NoDataFacts {
  /** The place is registered but its feature is not built yet. */
  planned?: boolean;
  /** Rows the view has before its filters, and how many the filters hid. */
  total?: number;
  filteredOut?: number;
  /** The filters in words ("Source: GitHub"), for the title. */
  filters?: string;
  /** Open pull requests in the sources, from the view's own read; null when it does not know. */
  openInSources?: number | null;
  /** Team health: the history it has and the history it needs, in days. */
  historyDays?: number;
  neededDays?: number;
  /** The Full queue: the view that is empty, what it is for, and whether (and how many) all open could be shown instead (`null`: yes, count unknown). */
  /** What the view lists, singular ("closed PR"); default "pull request". */
  noun?: string;
  viewLabel?: string;
  viewHint?: string;
  showAll?: number | null;
}

export type NoDataActionId = 'show-all' | 'open-sources' | 'try-sample' | 'open-credentials' | 'sync-now' | 'clear-filters' | 'open-queue' | 'retry';

export interface NoDataAction {
  id: NoDataActionId;
  label: string;
}

export type NoDataKind = 'loading' | 'failed' | 'planned' | 'no-source' | 'first-sync' | 'problem' | 'filtered' | 'history' | 'empty';

export interface NoDataWords {
  kind: NoDataKind;
  title: string;
  hint?: string;
  action?: NoDataAction;
  secondary?: NoDataAction;
}

export interface NoDataInput {
  read: DataStateRead;
  view: NoDataView;
  facts: NoDataFacts;
  /** The app's clock, for "try again at 14:05". */
  now: number;
  /** Sample data is on: the real data state does not apply, and the screen never says "no source". */
  sample?: boolean;
  /** The screen can offer sample data (only the shell sets it, and only with no source). */
  canSample?: boolean;
}

const LABEL: Record<NoDataView, string> = { focus: 'Focus', queue: 'Full queue', history: 'History', health: 'Team health', identity: 'Identity', pr: 'Pull request' };
const OPEN_QUEUE: NoDataAction = { id: 'open-queue', label: 'Open Full queue' };

const plural = (noun: string): string => `${noun}s`;

const names = (list: readonly DataStateSource[]): string => (list.length <= 2 ? list.map((s) => s.displayName).join(' and ') : `${String(list.length)} sources`);

const when = (at: number, now: number): string => {
  const m = Math.max(1, Math.ceil((at - now) / 60_000));
  if (m <= 90) return `in ${count(m, 'minute')}`;
  return `at ${new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
};

const attention = (s: DataStateSource): boolean => s.state === 'failed' || s.state === 'partial' || s.credential === 'refused' || s.credential === 'missing';

function problemWords(data: DataStateResponse, now: number): NoDataWords {
  const bad = data.sources.filter(attention);
  const [s] = bad;
  const more = bad.length > 1 ? ` ${count(bad.length - 1, 'other source')} also need${bad.length === 2 ? 's' : ''} attention.` : '';
  if (s === undefined) return { kind: 'problem', title: "Couldn't read your sources", hint: 'Open Settings to see what is wrong.', action: { id: 'open-sources', label: 'Open Settings, Sources' } };
  if (s.credential === 'refused') {
    return { kind: 'problem', title: `Couldn't read ${s.displayName}: the credential was refused`, hint: `Open Credentials to test it or replace it. What is cached stays readable.${more}`, action: { id: 'open-credentials', label: 'Open Credentials' } };
  }
  if (s.credential === 'missing') {
    return { kind: 'problem', title: `Couldn't read ${s.displayName}: the credential cannot be read here`, hint: `Check where it is kept in Credentials, then test it.${more}`, action: { id: 'open-credentials', label: 'Open Credentials' } };
  }
  if (s.state === 'partial') {
    const limited = /rate/i.test(s.reason ?? '');
    return {
      kind: 'problem',
      title: limited ? `${s.displayName} is limiting requests` : `Some of ${s.displayName} could not be read`,
      hint: `${s.resumeAt === undefined ? 'It will try again soon.' : `It will try again ${when(s.resumeAt, now)}.`}${more}`,
    };
  }
  return { kind: 'problem', title: `Couldn't read ${s.displayName}`, hint: `${s.reason === undefined ? 'The last sync did not finish.' : `${s.reason[0]?.toUpperCase() ?? ''}${s.reason.slice(1)}.`} Nothing was changed.${more}`, action: { id: 'sync-now', label: 'Try again' } };
}

function emptyWords(view: NoDataView, facts: NoDataFacts, known: number | null): NoDataWords {
  const open = facts.openInSources === undefined ? known : facts.openInSources;
  switch (view) {
    case 'focus':
      return {
        kind: 'empty',
        title: 'Nothing waiting on you',
        hint: open === null ? 'Pull requests that need you appear here.' : open === 0 ? 'Your sources have no open pull requests.' : `${count(open, 'open pull request')} in your sources.`,
        action: { id: 'open-queue', label: 'Show all open' },
      };
    case 'queue':
      if (facts.viewLabel !== undefined) {
        return {
          kind: 'empty',
          title: `No pull requests in ${facts.viewLabel}`,
          ...(facts.viewHint === undefined || facts.viewHint === '' ? {} : { hint: facts.viewHint }),
          ...(facts.showAll === undefined ? {} : { action: { id: 'show-all' as const, label: facts.showAll === null ? 'Show all open' : `Show all open (${String(facts.showAll)})` } }),
        };
      }
      if (open !== null && open > 0) return { kind: 'empty', title: 'Nothing in this view', hint: `${count(open, 'open pull request')} in your sources.` };
      if (open === 0) return { kind: 'empty', title: 'No open pull requests', hint: 'Your sources have none open right now.' };
      return { kind: 'empty', title: 'Nothing to list', hint: 'Pull requests appear here once a sync has read them.' };
    case 'history':
      return { kind: 'empty', title: 'No history yet', hint: facts.viewHint ?? 'Pull requests you reviewed or opened appear here once they close.' };
    case 'health':
      return { kind: 'empty', title: 'No team data yet', hint: 'Team health is built from the merged pull requests of your sources.' };
    case 'identity':
      return { kind: 'empty', title: 'No identity yet', hint: 'Who you are on a source appears after its first sync.' };
    case 'pr':
      return { kind: 'empty', title: 'No pull request to show', hint: 'Pick one from the list.' };
  }
}

/** Buttons that go to Settings or to sample data: a panel that is already in Settings does not offer them. */
const LEAVES_SETTINGS: readonly NoDataActionId[] = ['open-sources', 'open-credentials', 'try-sample'];

export function noDataWords(input: NoDataInput): NoDataWords {
  const w = wordsFor(input);
  if (input.view !== 'identity') return w;
  const { action, secondary, ...rest } = w;
  return { ...rest, ...(action === undefined || LEAVES_SETTINGS.includes(action.id) ? {} : { action }), ...(secondary === undefined || LEAVES_SETTINGS.includes(secondary.id) ? {} : { secondary }) };
}

function wordsFor({ read, view, facts, now, sample = false, canSample = false }: NoDataInput): NoDataWords {
  if (facts.planned === true) return { kind: 'planned', title: `${LABEL[view]} arrives soon`, hint: 'It is not built yet. The Full queue lists every pull request meanwhile.', action: OPEN_QUEUE };

  const data = !sample && read.state === 'ready' ? read.data : undefined;
  if (!sample) {
    if (read.state === 'loading') return { kind: 'loading', title: 'Loading' };
    if (read.state === 'failed') return { kind: 'failed', title: 'Could not tell why this is empty', hint: read.message, action: { id: 'retry', label: 'Try again' } };
    if (data?.phase === 'no-source') {
      return {
        kind: 'no-source',
        title: 'No source yet',
        hint: view === 'identity' ? 'Connect GitHub or Azure DevOps under Sources, and your accounts appear here after the first sync.' : 'Connect GitHub or Azure DevOps in Settings, and your pull requests appear here.',
        action: { id: 'open-sources', label: 'Open Settings, Sources' },
        ...(canSample ? { secondary: { id: 'try-sample' as const, label: 'Try with sample data' } } : {}),
      };
    }
    if (data?.phase === 'first-sync') {
      const reading = data.sources.filter((s) => s.state === 'syncing' || s.state === 'never');
      return { kind: 'first-sync', title: `Reading your pull requests from ${names(reading)}`, hint: 'The first sync fills this in. It updates by itself.' };
    }
  }

  // A filter that hid every row is the true reason, whatever else is going on (the sync notice speaks for the sources).
  if (facts.filteredOut !== undefined && facts.filteredOut > 0) {
    const noun = facts.noun ?? 'pull request';
    return {
      kind: 'filtered',
      title: facts.filters === undefined ? `No ${plural(noun)} match your filters` : `No ${plural(noun)} match ${facts.filters}`,
      hint: `${count(facts.filteredOut, noun)} ${facts.filteredOut === 1 ? 'is' : 'are'} hidden by your filters.`,
      action: { id: 'clear-filters', label: 'Clear filters' },
    };
  }
  if (data?.phase === 'problem' && (data.openPrs ?? 0) === 0) return problemWords(data, now);

  if (view === 'health' && facts.historyDays !== undefined && facts.neededDays !== undefined && facts.historyDays < facts.neededDays) {
    const weeks = Math.round(facts.neededDays / 7);
    return {
      kind: 'history',
      title: facts.neededDays % 7 === 0 ? `Team health needs ${count(weeks, 'week')} of history` : `Team health needs ${count(facts.neededDays, 'day')} of history`,
      hint: facts.historyDays === 0 ? 'You have no history yet.' : `You have ${count(facts.historyDays, 'day')} so far.`,
    };
  }
  return emptyWords(view, facts, data === undefined ? null : data.openPrs);
}
