/**
 * The product's vocabulary: one name for each action and each place, so a screen never invents its own (AC-F18-2.3;
 * UX-23, UX-24 and UX-37 in the walkthrough review). A section that needs one of these words imports it from here;
 * the glossary a person reads is `docs/learn/glossary.md`, and a test keeps the two in step.
 */

export type NamedPlatform = 'github' | 'ado';

/** What each platform is called, in full, everywhere it is named. */
export const PLATFORM_LABEL: Readonly<Record<NamedPlatform, string>> = { github: 'GitHub', ado: 'Azure DevOps' };

export const NAMES = {
  /** The product, in the title bar, About and the docs. */
  product: 'PR Review Dash',
  /** Going into a review, from every list, card and row: one verb. What is new about it goes in a chip ("3 new commits", "AI findings"), not in the label. */
  review: 'Review',
  /** The most urgent section of Focus. Never "Immediate action". */
  critical: 'Critical',
  /** Hiding an item for a while. Never "1h" or "Later" alone. */
  snooze: 'Snooze',
  /** The full list of pull requests: the tab, and the place Back returns to. */
  fullQueue: 'Full queue',
} as const;

/** Leaving the app for the platform's own page: the only use of "Open in". Going into a review in the app is {@link NAMES.review}. */
export const openInPlatform = (platform: NamedPlatform): string => `Open in ${PLATFORM_LABEL[platform]}`;

/** The Back button's label: "Back to Full queue". */
export const backTo = (place: string): string => `Back to ${place}`;

/** "1 thread", "2 threads": a count with its noun in the right number, so no screen writes "1 threads". */
export const count = (n: number, one: string, many = `${one}s`): string => `${String(n)} ${n === 1 ? one : many}`;

/**
 * The host a source's pull requests are on: the host of its web address (GitHub: the origin, GitHub Enterprise Server its own host; Azure DevOps:
 * the address of the organisation or collection). The one place that derives it, for the check that "Open in" links to a configured source and
 * to nothing else. `undefined` when the address is not a web address.
 */
export const webHostOf = (source: { baseUrl: string }): string | undefined => {
  try {
    const host = new URL(source.baseUrl).hostname.toLowerCase();
    return host === '' ? undefined : host;
  } catch {
    return undefined;
  }
};

/**
 * A link is made only from a web address: http or https with a host. A script, a data URL or anything else is never made
 * clickable. Plain http is allowed because a self-hosted platform, and the local mock servers, may be served over it; the link
 * is for the user to open in a new tab, never for the app to fetch.
 */
export const safeHref = (url: string | undefined): string | undefined => {
  if (url === undefined || !/^https?:\/\/[^/\s]/i.test(url)) return undefined;
  try {
    return new URL(url).hostname === '' ? undefined : url;
  } catch {
    return undefined;
  }
};
