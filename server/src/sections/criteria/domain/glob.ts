// A small glob matcher for the `glob` operator (F17 T002). Written here, not taken from a library, because a criterion's
// patterns are user and pack input and the usual glob-to-regular-expression translation can backtrack for a very long time
// (a pattern of many `*` against a long text). This one is a dynamic program over (pattern position, text position), so
// the work is at most pattern length times text length, whatever the pattern says. It matches text only; nothing here opens a path.
//
// Syntax: `*` any run of characters except `/`; `**` any run including `/`; `**/` zero or more whole directories; a trailing
// `/**` also matches the directory itself; `?` one character except `/`; `{a,b}` alternatives (one level, at most 16).
// Everything else is literal and case-sensitive. A leading dot is an ordinary character.

export const MAX_PATTERN = 256;
export const MAX_TEXT = 4096;
const MAX_ALTERNATIVES = 16;

type Token = { k: 'lit'; c: string } | { k: 'star' } | { k: 'globstar' } | { k: 'dirs' } | { k: 'one' };

function expandBraces(pattern: string): string[] {
  const open = pattern.indexOf('{');
  if (open === -1) return [pattern];
  const close = pattern.indexOf('}', open);
  if (close === -1) throw new Error('a { in a glob needs a closing }');
  const head = pattern.slice(0, open);
  const tail = pattern.slice(close + 1);
  const options = pattern.slice(open + 1, close).split(',');
  if (options.some((o) => o.includes('{'))) throw new Error('glob braces cannot be nested');
  if (options.length > MAX_ALTERNATIVES) throw new Error(`a glob brace takes at most ${MAX_ALTERNATIVES} alternatives`);
  const out = options.flatMap((o) => expandBraces(head + o + tail));
  if (out.length > MAX_ALTERNATIVES) throw new Error(`a glob expands to at most ${MAX_ALTERNATIVES} patterns`);
  return out;
}

function tokenize(pattern: string): Token[] {
  const out: Token[] = [];
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i] as string;
    if (c === '*') {
      if (pattern[i + 1] === '*') {
        if (pattern[i + 2] === '/') {
          out.push({ k: 'dirs' });
          i += 2;
        } else {
          out.push({ k: 'globstar' });
          i += 1;
        }
      } else out.push({ k: 'star' });
    } else if (c === '?') out.push({ k: 'one' });
    else out.push({ k: 'lit', c });
  }
  return out;
}

function matchTokens(t: readonly Token[], s: string): boolean {
  const n = t.length;
  const m = s.length;
  // reach[j] after processing token i: the text positions the first i tokens can end at.
  let reach = new Array<boolean>(m + 1).fill(false);
  reach[0] = true;
  for (let i = 0; i < n; i++) {
    const tok = t[i] as Token;
    const next = new Array<boolean>(m + 1).fill(false);
    if (tok.k === 'lit') {
      for (let j = 0; j < m; j++) if (reach[j] && s[j] === tok.c) next[j + 1] = true;
    } else if (tok.k === 'one') {
      for (let j = 0; j < m; j++) if (reach[j] && s[j] !== '/') next[j + 1] = true;
    } else if (tok.k === 'star') {
      let run = false;
      for (let j = 0; j <= m; j++) {
        if (reach[j]) run = true;
        if (run) next[j] = true;
        if (j < m && s[j] === '/') run = false;
      }
    } else if (tok.k === 'globstar') {
      let run = false;
      for (let j = 0; j <= m; j++) {
        if (reach[j]) run = true;
        if (run) next[j] = true;
      }
    } else {
      // `**/`: nothing, or any text that ends with a `/`
      let run = false;
      for (let j = 0; j <= m; j++) {
        if (reach[j]) run = true;
        if (run && (j === 0 || s[j - 1] === '/')) next[j] = true;
        if (reach[j]) next[j] = true;
      }
    }
    reach = next;
  }
  return reach[m] === true;
}

/** Compiles one or more globs to a test over text. Throws, naming the problem, for a pattern it will not take. */
export function compileGlob(patterns: string | readonly string[]): (text: string) => boolean {
  const list = typeof patterns === 'string' ? [patterns] : patterns;
  const compiled: Token[][] = [];
  for (const p of list) {
    if (p === '' || p.length > MAX_PATTERN) throw new Error(`glob patterns are 1 to ${MAX_PATTERN} characters`);
    for (const alt of expandBraces(p)) {
      compiled.push(tokenize(alt));
      // `dir/**` also matches `dir` itself
      if (alt.endsWith('/**')) compiled.push(tokenize(alt.slice(0, -3)));
    }
  }
  return (text) => text.length <= MAX_TEXT && compiled.some((t) => matchTokens(t, text));
}
