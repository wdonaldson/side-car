import { ApiError, type ApiClient } from "@prdash/shared";
import type { PrStatus } from "./route-resolver.js";

/** Says what is known about a pull request a place names. Answers `null` when it cannot tell (offline, the service failed): the place is then left alone. */
export type PrStatusSource = (prKey: string) => Promise<PrStatus | null>;

const ALL_OPEN = { view: "all", limit: '500' } as const;

/**
 * The stand-in until the cache can answer by key (F01 sync, F06 review): the open PRs are the "All open" view of the
 * Full queue, the closed ones are History, and anything else is a pull request this user cannot see. It reads what
 * the service already serves and writes nothing. A failure of either read is "unknown", never "gone".
 */
export function standInPrStatus(api: ApiClient): PrStatusSource {
  return async (prKey) => {
    try {
      const open = await api.queue(ALL_OPEN);
      if (open.items.some((i) => i.prKey === prKey)) return "open";
      // The first page does not hold every open PR when more than 500 are open: then the answer is not known.
      if (open.total > open.items.length) return null;
      try {
        await api.historyEntry({ pr: prKey });
        return "closed";
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) return "unseen";
        return null;
      }
    } catch (e) {
      // Nothing connected yet answers 404 from the queue: there is no list to return to, so the link is to something unseen.
      if (e instanceof ApiError && e.status === 404) return "unseen";
      return null;
    }
  };
}
