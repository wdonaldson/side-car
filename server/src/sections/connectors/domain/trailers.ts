/**
 * Commit trailers, for who or what wrote a PR (F04 T001, plan D6). One pure function for both platforms: from each commit message
 * it keeps (1) the lines of the last paragraph that look like `Token: value`, where the token is letters and hyphens
 * (`Co-Authored-By`, `Signed-off-by`, `Generated-by`), and (2) any line that begins "Generated with" or "Authored by an agent",
 * the signatures agents add (an emoji or other symbol before the phrase does not matter). Nothing else of a message is kept.
 *
 * A commit message is chosen by the author of the PR, so it is hostile text: every scan is linear and no pattern is built from the
 * text, a line is cut at 200 characters, a PR keeps at most 50 lines, and control characters become spaces. The lines are stored
 * as data, never logged, and matched downstream only by literal strings.
 */

export const MAX_TRAILER_LINE_LENGTH = 200;
export const MAX_TRAILER_LINES = 50;

const SIGNATURES = ['generated with', 'authored by an agent'] as const;

const isLetter = (code: number): boolean => (code >= 65 && code <= 90) || (code >= 97 && code <= 122);

/** `Token: value`: letters and hyphens, starting with a letter, a colon, a space, and something after it. */
function isTrailer(line: string): boolean {
  let i = 0;
  while (i < line.length) {
    const code = line.charCodeAt(i);
    if (isLetter(code) || (code === 45 && i > 0)) i += 1;
    else break;
  }
  if (i === 0 || line.charCodeAt(i) !== 58 /* : */ || line.charCodeAt(i + 1) !== 32 /* space */) return false;
  for (let j = i + 2; j < line.length; j += 1) if (line.charCodeAt(j) !== 32) return true;
  return false;
}

/** A signature line: the phrase comes first once leading symbols, emoji and spaces are skipped. */
function isSignature(line: string): boolean {
  let i = 0;
  while (i < line.length && !isLetter(line.charCodeAt(i))) i += 1;
  const rest = line.slice(i, i + 24).toLowerCase();
  return SIGNATURES.some((s) => rest.startsWith(s));
}

/** The line as stored: control characters are spaces, the ends are trimmed, and it is cut without splitting a surrogate pair. */
function clean(line: string): string {
  // eslint-disable-next-line no-control-regex -- the control range is what is being removed
  let out = line.slice(0, MAX_TRAILER_LINE_LENGTH + 1).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  if (out.length > MAX_TRAILER_LINE_LENGTH) out = out.slice(0, MAX_TRAILER_LINE_LENGTH);
  const last = out.charCodeAt(out.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) out = out.slice(0, -1);
  return out;
}

/** The lines the commit messages carry that name an author, in commit order, without repeats, at most {@link MAX_TRAILER_LINES}. */
export function extractTrailers(messages: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const keep = (raw: string): void => {
    const line = clean(raw);
    if (line === '' || seen.has(line)) return;
    seen.add(line);
    out.push(line);
  };
  for (const message of messages) {
    if (out.length >= MAX_TRAILER_LINES) break;
    const lines = message.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
    // The last paragraph starts after the last blank line that has text before it; the subject alone is never a paragraph of trailers.
    let end = lines.length;
    while (end > 0 && lines[end - 1]?.trim() === '') end -= 1;
    let start = end;
    while (start > 0 && lines[start - 1]?.trim() !== '') start -= 1;
    const hasEarlierText = lines.slice(0, start).some((l) => l.trim() !== '');
    for (let i = 0; i < lines.length && out.length < MAX_TRAILER_LINES; i += 1) {
      const line = lines[i] as string;
      const inLastParagraph = hasEarlierText && i >= start && i < end;
      if ((inLastParagraph && isTrailer(line)) || isSignature(line)) keep(line);
    }
  }
  return out;
}

/**
 * What a connector learned about a PR's commits, by the head it read them at: a PR whose head did not move has the same commits, so it is
 * not asked again. `lines` is undefined when the commits could not be read (and that is remembered too). It lives as long as the
 * connector, one per source; losing it costs one read.
 */
export type TrailerMemory = Map<string, { sha: string; lines: string[] | undefined }>;
export const TRAILER_MEMORY_MAX = 2000;
