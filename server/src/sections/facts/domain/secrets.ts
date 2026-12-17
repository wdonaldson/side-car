import { TOKEN_PATTERNS } from '@prdash/core';

// Secret-like strings in the lines a PR adds to a manifest or a CI configuration (F17 T014). Two shapes: a token the logger would
// scrub (`TOKEN_PATTERNS`, shared so the two stay in step) and a secret-named key given a literal value. A finding names the line
// and the key or the kind of token, never the value: the result is shown to the user and kept in the Activity log.
//
// The text is hostile input: a line is attacker-chosen. The key is found by one pass over the line (no regular expression that can
// backtrack), a line longer than MAX_LINE is not scanned at all, and the caller is told how many were skipped so the check never says
// "complete" when it did not look.

export interface SecretFinding {
  line: number;
  /** The key that holds it, or the kind of token. */
  what: string;
}

export interface SecretScan {
  findings: SecretFinding[];
  /** Added lines too long to scan. A minified file has them; the result is then not "no secret" but unknown. */
  skipped: number;
}

const MAX_PER_FILE = 3;
/** The longest line scanned. A hand-written manifest or workflow line is far shorter. */
export const MAX_LINE = 2000;
const KEYWORDS = ['secret', 'password', 'passwd', 'token', 'apikey', 'api_key', 'api-key', 'accesskey', 'access_key', 'access-key', 'privatekey', 'private_key', 'private-key', 'credential'];
/** A value that refers to a secret held elsewhere, or is not one. */
const REFERENCE = /^(?:\$|\{\{|<|%|\(|secrets\.|env\.|vars\.|true$|false$|null$|none$|\*+$|x+$)/i;

const isKeyChar = (c: number): boolean => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 46 || c === 45;
const isSpace = (c: number): boolean => c === 32 || c === 9 || c === 13;
const isQuote = (c: number): boolean => c === 34 || c === 39;
const endsValue = (c: number): boolean => isSpace(c) || isQuote(c) || c === 35 || c === 44 || c === 59;

/** The secret-named key of a line with a literal value, found in one pass: the key and its value. */
function keyedLiteral(line: string): { key: string; value: string } | undefined {
  const n = line.length;
  let i = 0;
  while (i < n) {
    if (!isKeyChar(line.charCodeAt(i))) { i += 1; continue; }
    let j = i;
    while (j < n && isKeyChar(line.charCodeAt(j))) j += 1;
    const key = line.slice(i, j);
    i = j;
    const lower = key.toLowerCase();
    if (!KEYWORDS.some((k) => lower.includes(k))) continue;
    let p = j;
    if (p < n && isQuote(line.charCodeAt(p))) p += 1;
    while (p < n && isSpace(line.charCodeAt(p))) p += 1;
    if (p >= n || (line[p] !== ':' && line[p] !== '=')) continue;
    p += 1;
    while (p < n && isSpace(line.charCodeAt(p))) p += 1;
    if (p < n && isQuote(line.charCodeAt(p))) p += 1;
    let q = p;
    while (q < n && !endsValue(line.charCodeAt(q))) q += 1;
    return { key, value: line.slice(p, q) };
  }
  return undefined;
}

/** The lines of `head` that `base` does not have, scanned. `base` is the file before the PR, when there was one. */
export function scanAddedLines(head: string, base: string | undefined): SecretScan {
  const before = new Set((base ?? '').split('\n').map((l) => l.trim()));
  const findings: SecretFinding[] = [];
  let skipped = 0;
  const lines = head.split('\n');
  for (let i = 0; i < lines.length && findings.length < MAX_PER_FILE; i += 1) {
    const line = lines[i] ?? '';
    if (before.has(line.trim())) continue;
    if (line.length > MAX_LINE) { skipped += 1; continue; }
    const token = TOKEN_PATTERNS.find(({ pattern }) => new RegExp(pattern.source, pattern.flags.replace('g', '')).test(line));
    if (token !== undefined) {
      findings.push({ line: i + 1, what: token.name });
      continue;
    }
    const kv = keyedLiteral(line);
    if (kv !== undefined && kv.value.length >= 12 && !REFERENCE.test(kv.value)) findings.push({ line: i + 1, what: kv.key });
  }
  return { findings, skipped };
}
