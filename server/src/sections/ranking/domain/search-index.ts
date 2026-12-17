// Keeping the queue search index current (F02 T016, AC-F02-4.1). The index itself is a derived table behind the
// `SearchIndex` port in @prdash/contracts; this is the change-event consumer that refreshes it, and the catch-up the worker
// runs. Nothing here imports a database, and no PR text is logged.

import type { LoggerFactory } from '@prdash/core';
import type { ChangeEvent, EventConsumer, SearchIndex } from '@prdash/contracts';

export const SEARCH_CONSUMER = 'search-index';

/** The events after which a PR's indexed text may have changed: its title, author, work items, comments, or whether it is open. */
export const SEARCH_EVENT_KINDS = ['pr.discovered', 'pr.opened', 'pr.updated', 'pr.reopened', 'pr.merged', 'pr.closed', 'pr.moved', 'comment.added'] as const satisfies readonly ChangeEvent['kind'][];

/** The consumer: re-reads each touched PR from the cache. A replay (Simulate) changes nothing. */
export function createSearchIndexConsumer(index: Pick<SearchIndex, 'refresh'>, logs?: LoggerFactory): EventConsumer {
  const log = logs?.log('prdash:ranking:search-index');
  return {
    name: SEARCH_CONSUMER,
    kinds: SEARCH_EVENT_KINDS,
    async handle(events, ctx) {
      if (ctx.dryRun) return;
      const keys = [...new Set(events.flatMap((e) => (e.prKey === undefined ? [] : [e.prKey])))];
      if (keys.length === 0) return;
      await index.refresh(keys);
      log?.debug('search-index.refreshed', { prs: keys.length });
    },
  };
}

/** The part of the event log the catch-up needs. The storage adapter has all of it. */
export interface SearchEventLog {
  readAfter(seq: number, limit: number): Promise<ChangeEvent[]>;
  lastSeq(): Promise<number>;
  cursor(consumer: string): Promise<number>;
  advance(consumer: string, seq: number): Promise<void>;
}

export interface CatchUpDeps {
  log: SearchEventLog;
  index: SearchIndex;
  /** Events handled per read. */
  batch?: number;
  /** Where `prdash:ranking:search-index` goes. Default: nowhere. */
  logs?: LoggerFactory;
}

/**
 * Brings the index up to the end of the log. A consumer that has never run (cursor 0) builds the whole index from the
 * cache and starts at the end of the log, because the cache already holds everything those events described. After that
 * it handles the events after its cursor in order, and moves the cursor only once a batch is done, so a failure repeats
 * the batch (refreshing a PR twice is harmless). Returns how many events it handled.
 */
export async function catchUpSearchIndex(deps: CatchUpDeps): Promise<number> {
  const log = deps.logs?.log('prdash:ranking:search-index');
  const consumer = createSearchIndexConsumer(deps.index, deps.logs);
  const batch = deps.batch ?? 500;
  let cursor = await deps.log.cursor(SEARCH_CONSUMER);
  if (cursor === 0) {
    const end = await deps.log.lastSeq();
    await deps.index.rebuild();
    if (end > 0) await deps.log.advance(SEARCH_CONSUMER, end);
    log?.info('search-index.rebuilt', { upTo: end });
    return 0;
  }
  let handled = 0;
  for (;;) {
    const events = await deps.log.readAfter(cursor, batch);
    if (events.length === 0) {
      if (handled > 0) log?.info('search-index.caught-up', { events: handled, cursor });
      return handled;
    }
    await consumer.handle(events.filter((e) => (consumer.kinds as readonly string[]).includes(e.kind)), { dryRun: false });
    cursor = events[events.length - 1]?.seq ?? cursor;
    await deps.log.advance(SEARCH_CONSUMER, cursor);
    handled += events.length;
  }
}
