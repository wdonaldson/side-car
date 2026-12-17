import { TOKEN_PATTERNS } from '@prdash/core';

// Secret-like strings in the lines a PR adds to a manifest or a CI configuration (F17 T014). Two shapes: a token the logger would
// scrub (`TOKEN_PATTERNS`, shared so the two stay in step) and a secret-named key given a literal value. A finding names the line
// and the key or the kind of token, never the value: the result is shown to the user and kept in the Activity log.

export interface SecretFinding {
  line: number;
  /** The key that holds it, or the kind of token. */
  what: string;
}

const MAX_PER_FILE = 3;
const KEY = /(?:^|[\s"'.\-_])([A-Za-z0-9_.-]*(?:secret|passw(?:or)?d|passwd|token|api[-_]?key|access[-_]?key|private[-_]?key|credential)[A-Za-z0-9_.-]*)["']?\s*[:=]\s*["']?([^\s"'#,;]+)/i;
/** A value that refers to a secret held elsewhere, or is not one. */
const REFERENCE = /^(?:\$|\{\{|<|%|\(|secrets\.|env\.|vars\.|true$|false$|null$|none$|\*+$|x+$)/i;

/** The lines of `head` that `base` does not have, scanned. `base` is the file before the PR, when there was one. */
export function scanAddedLines(head: string, base: string | undefined): SecretFinding[] {
  const before = new Set((base ?? '').split('\n').map((l) => l.trim()));
  const out: SecretFinding[] = [];
  const lines = head.split('\n');
  for (let i = 0; i < lines.length && out.length < MAX_PER_FILE; i += 1) {
    const line = lines[i] ?? '';
    if (before.has(line.trim())) continue;
    const token = TOKEN_PATTERNS.find(({ pattern }) => new RegExp(pattern.source, pattern.flags.replace('g', '')).test(line));
    if (token !== undefined) {
      out.push({ line: i + 1, what: token.name });
      continue;
    }
    const m = KEY.exec(line);
    const key = m?.[1];
    const value = m?.[2];
    if (key !== undefined && value !== undefined && value.length >= 12 && !REFERENCE.test(value)) out.push({ line: i + 1, what: key });
  }
  return out;
}
