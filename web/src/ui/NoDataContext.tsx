import { createContext, useContext, type ReactNode } from 'react';
import { NoData } from './NoData.js';
import type { DataStateRead, NoDataActionId, NoDataFacts, NoDataView } from './no-data.js';

/**
 * What the shell tells every screen about why it might be empty: the data state it read once, whether sample data is on, whether it
 * can be offered, and what each button does. A screen renders `NoDataFor` with its view and the facts only it knows; it never reads the
 * data state, opens Settings or words a "no source" sentence itself (F18 story 8, AC-F18-8.7).
 */
export interface NoDataSupport {
  read: DataStateRead;
  /** Sample data is on (the real data state then does not apply). */
  sample: boolean;
  /** "Try with sample data" can be offered. */
  canSample: boolean;
  /** Runs a button of the shell's own (open Settings, try sample data, sync now, retry, open the Full queue). */
  act: (id: NoDataActionId) => void;
  now?: () => number;
}

const NoDataContext = createContext<NoDataSupport | null>(null);
export function NoDataProvider({ value, children }: { value: NoDataSupport; children: ReactNode }) {
  return <NoDataContext.Provider value={value}>{children}</NoDataContext.Provider>;
}

export interface NoDataForProps {
  view: NoDataView;
  facts?: NoDataFacts;
  /** What "Clear filters" does: only the screen owns its filters. */
  onClearFilters?: () => void;
  /** What "Show all open" does (the Full queue's own views). */
  onShowAll?: () => void;
}

/** Outside a shell (a story, a test) nothing is known about the sources: the view's own words apply, and none of them claims a source state. */
const NO_SHELL: DataStateRead = { state: 'ready', data: { phase: 'ready', sources: [], openPrs: null } };

/**
 * The reason this view is empty, from the shell's data state. Outside a shell it uses only the view's own words, never "no source".
 */
export function NoDataFor({ view, facts, onClearFilters, onShowAll }: NoDataForProps) {
  const support = useContext(NoDataContext);
  const read: DataStateRead = support?.read ?? NO_SHELL;
  return (
    <NoData
      read={read}
      view={view}
      {...(facts === undefined ? {} : { facts })}
      sample={support?.sample ?? false}
      canSample={support?.canSample ?? false}
      {...(support?.now === undefined ? {} : { now: support.now })}
      onAction={(id) => (id === 'clear-filters' ? onClearFilters?.() : id === 'show-all' ? onShowAll?.() : support?.act(id))}
    />
  );
}
