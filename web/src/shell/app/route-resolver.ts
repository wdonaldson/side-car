import { FOCUS, type Place } from "./routes.js";

/**
 * What the app knows about the pull request a place names (AC-F18-1.1, F18 T007): `open` (it is in the sources the
 * user sees), `closed` (merged or closed since the link was made) or `unseen` (not in any connected source, or not
 * visible to the user's credential). `null` is "not known yet" and leaves the place alone.
 */
export type PrStatus = "open" | "closed" | "unseen";

/** The note shown where the user lands when a place was replaced. Text only, never markup: part of it comes from the address. */
export interface PlaceNote {
  readonly title: string;
  readonly hint: string;
}

export type Resolution =
  | { readonly kind: "ok" }
  | { readonly kind: "redirect"; readonly to: Place; readonly note: PlaceNote };

/** The pull request a place points at: the selection of the Full queue, or `pr` on any other place (a review, a link). */
export function prRefOf(place: Place): string | null {
  const key =
    place.tab === "queue"
      ? place.params["sel"]
      : place.tab === "settings" || place.tab === "about"
        ? undefined
        : place.params["pr"];
  return key === undefined || key === "" ? null : key;
}

const NAME = /([^/]+\/[^/#!]+[#!]\d+)$/;

/** "acme/api#412" from a PR key; a plain phrase when the key does not look like one, because the address is user input. */
export function prName(key: string): string {
  const m = key.length <= 200 ? NAME.exec(key) : null;
  return m?.[1] ?? "that pull request";
}

/**
 * Where a place really goes. A pull request that closed meanwhile returns to its list with the view and filters kept
 * (the way back is the same address without the selection); one the user cannot see opens Focus. Both say so.
 */
export function resolvePlace(
  place: Place,
  status: PrStatus | null,
): Resolution {
  const key = prRefOf(place);
  if (key === null || status === null || status === "open")
    return { kind: "ok" };
  const name = prName(key);
  if (status === "closed") {
    const { sel: _sel, pr: _pr, ...rest } = place.params;
    void _sel;
    void _pr;
    const to: Place =
      place.tab === "queue"
        ? { tab: "queue", params: rest }
        : { tab: "queue", params: {} };
    return {
      kind: "redirect",
      to,
      note: {
        title: `${name} is no longer open`,
        hint: "It was merged or closed since this link was made, so it is not in the list. The list is shown instead.",
      },
    };
  }
  return {
    kind: "redirect",
    to: FOCUS,
    note: {
      title: `You cannot open ${name}`,
      hint: "It is not in a source you have connected, or your credential has no access to it. Focus is shown instead.",
    },
  };
}
