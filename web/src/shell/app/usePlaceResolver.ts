import { useCallback, useEffect, useRef, useState } from "react";
import type { PrStatusSource } from "./pr-status.js";
import { formatPlace, parsePlace, type Place } from "./routes.js";
import { prRefOf, resolvePlace, type PlaceNote } from "./route-resolver.js";
import type { ShownNote } from "./PlaceNote.js";

/**
 * Keeps the user from landing on a place that is gone (F18 edge cases, T007). A place is checked when the app opens on
 * an address and when the browser's Back or Forward returns to one, which is when a pull request can have closed or a
 * link can name one the user cannot see; opening a pull request from a list is not checked, since the list holds it.
 * A place found gone is replaced in the history (so Back does not return to it) and a note says why. With no status
 * source, or when the status is not known, nothing changes.
 */
export function usePlaceResolver(
  place: Place,
  go: (place: Place, options?: { replace?: boolean }) => void,
  status: PrStatusSource | undefined,
): ShownNote | null {
  const [shown, setShown] = useState<{ note: PlaceNote; at: string } | null>(
    null,
  );
  const goRef = useRef(go);
  goRef.current = go;

  useEffect(() => {
    if (status === undefined) return undefined;
    let alive = true;
    const check = () => {
      const hash = window.location.hash;
      const asked = parsePlace(hash);
      const key = prRefOf(asked);
      if (key === null) return;
      // Asked a tick later, so the router has taken the place the browser moved to before the answer moves the user off it (the resolver may
      // listen before the router does, since it lives in a shell extension, a child of the frame).
      Promise.resolve()
        .then(() => status(key))
        .then(
          (found) => {
            // The user moved on while this was being asked: the answer is for a place they have left.
            if (!alive || window.location.hash !== hash) return;
            const resolved = resolvePlace(asked, found);
            if (resolved.kind === "ok") return;
            goRef.current(resolved.to, { replace: true });
            setShown({ note: resolved.note, at: formatPlace(resolved.to) });
          },
          () => undefined,
        );
    };
    check();
    window.addEventListener("popstate", check);
    return () => {
      alive = false;
      window.removeEventListener("popstate", check);
    };
  }, [status]);

  const dismiss = useCallback(() => setShown(null), []);
  // The note belongs to the place the user was sent to; a move elsewhere drops it.
  if (shown === null || shown.at !== formatPlace(place)) return null;
  return { note: shown.note, dismiss };
}
