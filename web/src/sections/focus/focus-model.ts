// What the Focus components say, without React (F03 T011, T012, T015): the words, icons and links for the five reasons, the AI
// state, ages and unknown facts. Pure, so each rule has a unit proof. Untrusted text (titles, excerpts, file names) passes
// through `plain` and is only ever rendered as text.

import { FOCUS_EXCERPT_MAX, openInPlatform, type FocusAi, type FocusReasonId, type QueueAuthor } from '@prdash/shared';
import type { IconName } from '../../ui/index.js';

/** The literal the queue uses for a fact the cache does not hold. It is shown as "not known", never as 0, false or a good state. */
export const UNKNOWN = 'unknown' as const;
export const NOT_KNOWN = 'not known';

/** The tile and tag text for each reason, and what it means (the tooltip). */
export const REASON_TEXT: Readonly<Record<FocusReasonId, { tile: string; tag: string; means: string }>> = {
  requested: { tile: 'Requested of you', tag: 'Review requested', means: 'You, or a team you are in, were asked to review this PR, and it is your turn.' },
  raised: { tile: 'Raised by auto-review', tag: 'Raised by AI', means: 'An auto-review rule found something worth a person looking at. AI is advisory and may be wrong.' },
  owner: { tile: 'Code owner', tag: 'Code owner', means: 'This PR changes files you own, by a CODEOWNERS rule or a path policy.' },
  mentioned: { tile: 'Mentioned', tag: 'Mentioned', means: 'Someone mentioned you in a comment that has no reply from you yet.' },
  yours: { tile: 'Yours', tag: 'Your PR', means: 'You wrote this PR, and it needs something from you.' },
};

/** The icons the app already has for each reason. The clock is `stale`; the AI marks are `ai`. */
export const REASON_ICON: Readonly<Record<FocusReasonId, IconName>> = { requested: 'requested', raised: 'ai', owner: 'codeowner', mentioned: 'mention', yours: 'team' };

/** The keys that filter to a reason, in the order of the tiles (T017 registers them; the tiles only announce them). */
export const REASON_KEY: Readonly<Record<FocusReasonId, string>> = { requested: '1', raised: '2', owner: '3', mentioned: '4', yours: '5' };

/** A link is made only for a web address: a script, a data URL or plain http is never made clickable. */
export const safeHref = (url: string): string | undefined => (/^https:\/\//i.test(url) ? url : undefined);

/** The review screen for a PR (`#review=<pr key>`). */
export const reviewHref = (prKey: string): string => `#review=${encodeURIComponent(prKey)}`;

// Control characters and the bidirectional overrides that make text read in another order than it is written.
// eslint-disable-next-line no-control-regex
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g;

/** Untrusted text as it is shown: no control or direction-changing characters, one line of spaces, at most `max` characters ending in an ellipsis. */
export function plain(text: string, max: number = FOCUS_EXCERPT_MAX): string {
  const clean = text.replace(HIDDEN, '').replace(/\s+/g, ' ').trim();
  const chars = [...clean];
  return chars.length <= max ? clean : `${chars.slice(0, Math.max(0, max - 1)).join('').trimEnd()}…`;
}

/** "5h", or "3d" from two days: how long something waited. */
export const hours = (h: number): string => (h >= 48 ? `${String(Math.round(h / 24))}d` : h < 1 ? 'under 1h' : `${String(Math.round(h))}h`);

/** An age in hours, or "not known" when the cache does not hold it. */
export const ageText = (h: number | typeof UNKNOWN): string => (h === UNKNOWN ? NOT_KNOWN : `${hours(h)} ago`);

/** A time stamp as a clock time, for "Hidden until 14:30". */
export const clockTime = (ms: number, locale?: string): string => new Date(ms).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });

export function authorText(a: QueueAuthor): string {
  if (a.kind === 'human') return plain(a.name, 120);
  const owner = a.directedBy !== undefined ? `directed by ${plain(a.directedBy, 120)}` : a.ownerUnknown === true ? 'owner not known yet' : 'no owner';
  return `${plain(a.agent, 120)} (agent, ${owner})`;
}

/** A fact that may be unknown, as text: its words, or "not known". */
export const orNotKnown = <T>(v: T | typeof UNKNOWN, say: (v: T) => string): string => (v === UNKNOWN ? NOT_KNOWN : say(v));

/**
 * The AI state in a few words: exactly one of six, and none of them says the PR is clean (principle II). "No findings" is not
 * approval, so it says only that nothing was found.
 */
export function aiText(ai: FocusAi): string {
  switch (ai.state) {
    case 'findings': {
      const parts = [ai.high > 0 ? `${String(ai.high)} high` : '', ai.medium > 0 ? `${String(ai.medium)} medium` : '', ai.low > 0 ? `${String(ai.low)} low` : ''].filter(Boolean);
      return `AI: ${parts.length === 0 ? 'findings' : parts.join(', ')}`;
    }
    case 'none':
      return 'AI: no findings';
    case 'not-run':
      return 'AI: not run';
    case 'skipped':
      return `AI: skipped (${plain(ai.reason, 120)})`;
    case 'queued':
      return 'AI: queued';
    case 'reviewing':
      return 'AI: reviewing';
  }
}

/** The platform's name for the "Open in source" link. */
export const sourceName = (source: 'github' | 'ado'): string => openInPlatform(source);

/** The address of a Focus filter or selection: `#tab=focus&ff=owner&sel=<pr key>`. Empty values are left out. */
export function focusHash(params: { ff?: FocusReasonId | undefined; sel?: string | undefined }): string {
  const parts = ['tab=focus'];
  if (params.ff !== undefined) parts.push(`ff=${params.ff}`);
  if (params.sel !== undefined && params.sel !== '') parts.push(`sel=${encodeURIComponent(params.sel)}`);
  return `#${parts.join('&')}`;
}
