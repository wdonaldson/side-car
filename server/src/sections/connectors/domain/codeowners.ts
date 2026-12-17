import type { OwnershipRule } from '@prdash/contracts';

/**
 * CODEOWNERS, as GitHub reads it (F01 T012): the file parsed into ordered rules, and the one place that knows how a pattern
 * matches a path, so the last matching rule wins the same way everywhere. The connector returns the rules; matching a PR to
 * them is a consumer's job and goes through `matchCodeowners`.
 *
 * Owners are written the way a reviewer is named elsewhere in the model: a user is its login (`ada`), a team is `org/slug`
 * (`contoso/web`, as `TeamDto.name` and a team reviewer's `login`), an email stays an email. The `@` is dropped.
 *
 * Patterns follow gitignore with GitHub's differences: a pattern with no slash (other than a trailing one) matches at any
 * depth; a leading `/` anchors it at the root; a trailing `/` matches everything under a directory; a name with no wildcard
 * in its last part also covers what is under it; `*` stops at `/` (so `docs/*` matches files directly in `docs`, not below
 * it); `**` crosses `/`. Not supported, so such a line is reported and skipped (as GitHub does): `!`, `[ ]` ranges.
 */

export interface CodeownersProblem { line: number; message: string }
export interface ParsedCodeowners { rules: OwnershipRule[]; problems: CodeownersProblem[] }

const USER = /^@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\[bot\])?$/;
const TEAM = /^@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9][A-Za-z0-9._-]*$/;
const EMAIL = /^[^@\s/]+@[^@\s/]+\.[^@\s/]+$/;

/** A line's tokens: split on whitespace, `\ ` kept inside a token, and everything from a `#` that starts a token dropped. */
function tokens(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  for (let i = 0; i < line.length; i++) {
    const ch = line[i] as string;
    if (ch === '\\' && i + 1 < line.length) {
      cur += ch + (line[i + 1] as string);
      i++;
    } else if (/\s/.test(ch)) {
      if (cur !== '') out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur !== '') out.push(cur);
  const hash = out.findIndex((t, i) => i > 0 && t.startsWith('#'));
  return hash === -1 ? out : out.slice(0, hash);
}

/** Parses a CODEOWNERS file. `required` is whether the platform requires an owner's review, the same for every rule. */
export function parseCodeowners(text: string, opts: { required?: boolean } = {}): ParsedCodeowners {
  const rules: OwnershipRule[] = [];
  const problems: CodeownersProblem[] = [];
  text.replace(/^\u{FEFF}/u, '').split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (line === '' || (line.startsWith('#'))) return;
    const [pattern, ...owners] = tokens(line) as [string, ...string[]];
    if (pattern.startsWith('!')) return void problems.push({ line: i + 1, message: 'Negated patterns (!) are not supported.' });
    if (/(^|[^\\])\[/.test(pattern)) return void problems.push({ line: i + 1, message: 'Character ranges ([ ]) are not supported.' });
    const bad = owners.find((o) => !USER.test(o) && !TEAM.test(o) && !EMAIL.test(o));
    if (bad !== undefined) return void problems.push({ line: i + 1, message: 'An owner must be @user, @org/team or an email address.' });
    rules.push({
      pattern: pattern.replace(/^\\#/, '#').replace(/\\ /g, ' '),
      owners: owners.map((o) => (o.startsWith('@') ? o.slice(1) : o)),
      source: 'codeowners',
      order: rules.length,
      required: opts.required === true,
    });
  });
  return { rules, problems };
}

const escapeRe = (c: string): string => c.replace(/[.+^${}()|[\]\\/]/g, '\\$&');

/** The regular expression for a pattern, against a path with no leading slash. */
function compile(pattern: string): RegExp {
  const dirOnly = pattern.endsWith('/');
  const body = pattern.replace(/\/+$/, '');
  const anchored = body.startsWith('/') || body.slice(1).includes('/');
  const p = body.replace(/^\//, '');
  const last = p.split('/').pop() ?? '';
  let re = '';
  for (let i = 0; i < p.length; i++) {
    const ch = p[i] as string;
    if (ch === '*' && p[i + 1] === '*') {
      const atStart = i === 0 || p[i - 1] === '/';
      if (atStart && p[i + 2] === '/') {
        re += '(?:.*/)?';
        i += 2;
      } else if (atStart && i + 2 === p.length) {
        re += '.*';
        i += 1;
      } else {
        re += '.*';
        i += 1;
      }
    } else if (ch === '*') re += '[^/]*';
    else if (ch === '?') re += '[^/]';
    else if (ch === '\\' && i + 1 < p.length) re += escapeRe(p[++i] as string);
    else re += escapeRe(ch);
  }
  // What is under a directory is covered when the pattern names it (a trailing `/`, or no wildcard in its last part).
  const inherits = dirOnly || (!/[*?]/.test(last) && !p.endsWith('/**'));
  const tail = dirOnly ? '/.*' : inherits ? '(?:/.*)?' : '';
  return new RegExp(`^${anchored ? '' : '(?:.*/)?'}${re}${tail}$`);
}

const compiled = new WeakMap<OwnershipRule, RegExp>();

/**
 * The rule that owns `path`: the last one whose pattern matches (so a later line overrides an earlier one), or undefined when
 * none does. A matching rule with no owners means "no owner" and still wins over earlier rules.
 */
export function matchCodeowners(rules: readonly OwnershipRule[], path: string): OwnershipRule | undefined {
  const p = path.replace(/^\/+/, '');
  for (const rule of [...rules].sort((a, b) => b.order - a.order)) {
    let re = compiled.get(rule);
    if (re === undefined) {
      re = compile(rule.pattern);
      compiled.set(rule, re);
    }
    if (re.test(p)) return rule;
  }
  return undefined;
}
