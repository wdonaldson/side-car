/**
 * How the Credentials and Sources panels tell each other something changed (a credential added or removed, a source connected or
 * removed), so neither shows a stale "Not used yet" or "No credential is set up". The composition root makes one and hands it to
 * both; a panel never hears its own change. Without one a panel reads what it needs when it opens, as before.
 */
export interface Changes {
  /** `by` is whoever changed something: the listener of that same panel is skipped. */
  notify(by: object): void;
  subscribe(listener: () => void, by: object): () => void;
}

export function createChanges(): Changes {
  const listeners = new Set<{ listener: () => void; by: object }>();
  return {
    notify: (by) => {
      for (const l of [...listeners]) if (l.by !== by) l.listener();
    },
    subscribe: (listener, by) => {
      const entry = { listener, by };
      listeners.add(entry);
      return () => void listeners.delete(entry);
    },
  };
}
