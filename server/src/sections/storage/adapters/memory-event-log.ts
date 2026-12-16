import type { ChangeEvent } from '@prdash/contracts';
import { assertEvent, type EventLogDeps, type EventLogStore, type NewChangeEvent } from '../domain/event-log.js';

/** The event log in memory, for tests of anything that consumes it. It behaves as the SQLite one does (one shared suite). */
export function createMemoryEventLog(deps: EventLogDeps): EventLogStore {
  let events: ChangeEvent[] = [];
  let last = 0;
  const keys = new Set<string>();
  const cursors = new Map<string, number>();
  const keyOf = (e: Pick<NewChangeEvent, 'sourceId' | 'eventKey'>): string => `${e.sourceId}\u0000${e.eventKey}`;

  return {
    append: (batch) => {
      try {
        batch.forEach(assertEvent);
      } catch (e) {
        return Promise.reject(e instanceof Error ? e : new Error(String(e)));
      }
      let inserted = 0;
      let duplicates = 0;
      for (const e of batch) {
        if (keys.has(keyOf(e))) {
          duplicates++;
          continue;
        }
        keys.add(keyOf(e));
        events.push({ ...structuredClone(e), seq: ++last, id: deps.ulid(), ingestedAt: deps.now() });
        inserted++;
      }
      return Promise.resolve({ inserted, duplicates });
    },
    readAfter: (seq, limit) => Promise.resolve(events.filter((e) => e.seq > seq).slice(0, Math.max(0, limit)).map((e) => structuredClone(e))),
    lastSeq: () => Promise.resolve(last),
    cursor: (name) => Promise.resolve(cursors.get(name) ?? 0),
    advance: (name, seq) => {
      if (seq > last) return Promise.reject(new RangeError(`cursor ${name}: seq ${seq} is past the end of the log (${last})`));
      cursors.set(name, Math.max(cursors.get(name) ?? 0, seq));
      return Promise.resolve();
    },
    reset: (name, seq) => {
      if (!Number.isInteger(seq) || seq < 0 || seq > last) return Promise.reject(new RangeError(`cursor ${name}: seq ${seq} is outside 0..${last}`));
      cursors.set(name, seq);
      return Promise.resolve();
    },
    prune: (before) => {
      const keep = events.filter((e) => e.ingestedAt >= before);
      const removed = events.length - keep.length;
      for (const e of events) if (e.ingestedAt < before) keys.delete(keyOf(e));
      events = keep;
      return Promise.resolve(removed);
    },
  };
}
