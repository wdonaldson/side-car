import type { OwnershipRule } from '@prdash/contracts';

/**
 * Who owns which changed files (F03 T021, AC-F03-2.1 and 2.2; plan D5). A pure function over the connectors' neutral rules and the
 * user's identities; it opens no file and calls no platform. The rules come from a repository (CODEOWNERS) or a branch policy, so
 * their patterns are untrusted input: no regular expression is built from one. Patterns are matched by dynamic programming over
 * (pattern part, path part), so the work is bounded by their lengths whatever the pattern says.
 *
 * GitHub CODEOWNERS follows gitignore: a pattern with no slash except a trailing one matches at any depth; a leading or middle
 * slash anchors it to the repository root; `*` and `?` stay inside one path part; `**` crosses parts; a pattern that names a
 * directory (a trailing slash, a literal name or `**`) owns everything under it, but `docs/*` covers only the files directly in docs; the last matching rule in file order decides, and a deciding rule with no owners leaves the
 * file owned by nobody. Azure DevOps path policies are independent: each required policy owns the paths its filter matches
 * (`/folder/*`, `*.cs`, several joined with `;`, `!` to exclude), case-insensitively, and `*` there crosses `/`.
 */

export const MAX_PATTERN_LENGTH = 1024;
export const MAX_PATH_LENGTH = 4096;

/** The user as the directory knows them on one source. */
export interface OwnershipMe {
  logins: readonly string[];
  emails: readonly string[];
  /** The teams and groups the user belongs to: `org/team` for GitHub, the group name for Azure DevOps. */
  teams: readonly string[];
  /** False when the credential could not read team or group membership: a team owner then cannot be judged. */
  teamsReadable: boolean;
}

export interface OwnedFile {
  path: string;
  /** Which rule decided: `CODEOWNERS rule 4` or `policy 2`. */
  rule: string;
  pattern: string;
  via: 'codeowners' | 'path-policy';
  /** The owner token that makes the file the user's: their login, their email, or the team or group. */
  owner: string;
}

export interface OwnershipResult {
  /** Files the user owns, in the order given. */
  owned: OwnedFile[];
  /**
   * Files whose deciding rule names a team or group the user may be in, when membership could not be read. Not "not owner":
   * the provider turns these into an unknown fact, never into a denial.
   */
  undecided: string[];
}

const lower = (s: string): string => s.toLowerCase();
const stripAt = (s: string): string => (s.startsWith('@') ? s.slice(1) : s);
const isTeamToken = (token: string): boolean => (token.startsWith('@') && token.includes('/')) || token.startsWith('[') || token.includes('\\');

/** `*` any run of characters, `?` one character; everything else literal. Linear in the product of the two lengths at worst. */
function wildcard(pattern: string, text: string, crossSlash: boolean, ci: boolean): boolean {
  const p = ci ? lower(pattern) : pattern;
  const t = ci ? lower(text) : text;
  let pi = 0, ti = 0, star = -1, mark = 0;
  while (ti < t.length) {
    const pc = p[pi];
    if (pc === '*') {
      star = pi++;
      mark = ti;
    } else if (pc !== undefined && (pc === '?' ? crossSlash || t[ti] !== '/' : pc === t[ti])) {
      pi++;
      ti++;
    } else if (star !== -1 && (crossSlash || t[mark] !== '/')) {
      pi = star + 1;
      ti = ++mark;
    } else return false;
  }
  while (p[pi] === '*') pi++;
  return pi === p.length;
}

interface CompiledOwners {
  parts: string[];
  dirOnly: boolean;
}

/** A CODEOWNERS pattern as path parts; an unanchored one gets a leading `**` so it matches at any depth. */
function compileCodeowners(pattern: string): CompiledOwners | null {
  let p = pattern.trim();
  if (p === '' || p.length > MAX_PATTERN_LENGTH) return null;
  let anchored = false;
  if (p.startsWith('/')) {
    anchored = true;
    p = p.replace(/^\/+/, '');
  }
  const dirOnly = p.endsWith('/');
  p = p.replace(/\/+$/, '');
  if (p.includes('/')) anchored = true;
  const raw = p === '' ? ['**'] : p.split('/').filter((s) => s !== '');
  const parts: string[] = [];
  for (const part of anchored || p === '' ? raw : ['**', ...raw]) if (!(part === '**' && parts[parts.length - 1] === '**')) parts.push(part);
  return { parts, dirOnly };
}

/** Whether the pattern matches the path, or a directory the path is inside. */
function matchesCodeowners(c: CompiledOwners, path: readonly string[]): boolean {
  const n = path.length;
  let prev = new Array<boolean>(n + 1).fill(false);
  prev[0] = true;
  for (const part of c.parts) {
    const cur = new Array<boolean>(n + 1).fill(false);
    if (part === '**') {
      cur[0] = prev[0] as boolean;
      for (let j = 1; j <= n; j++) cur[j] = (prev[j] as boolean) || (cur[j - 1] as boolean);
    } else {
      for (let j = 1; j <= n; j++) cur[j] = (prev[j - 1] as boolean) && wildcard(part, path[j - 1] as string, false, false);
    }
    prev = cur;
  }
  // A match that ends at the last part names the file. One that ends earlier names a directory, which owns what is inside it only
  // when the pattern says a directory: a trailing slash, a literal name, or `**`. A wildcard last part such as `docs/*` covers the
  // files directly in the directory and not the ones nested under it (GitHub's rule, unlike gitignore).
  const last = c.parts[c.parts.length - 1] as string;
  const ownsDirectory = c.dirOnly || last === '**' || !/[*?]/.test(last);
  for (let k = 1; k <= n; k++) if (prev[k] && (k === n ? !c.dirOnly : ownsDirectory)) return true;
  return false;
}

/** An Azure DevOps path filter: `;`-joined patterns, `!` excludes, `*` crosses `/`, a folder owns what is under it. */
function matchesPolicy(filter: string, path: string): boolean {
  if (filter.length > MAX_PATTERN_LENGTH) return false;
  const norm = `/${path.replace(/^\/+/, '')}`;
  let included = false;
  for (const raw of filter.split(';')) {
    const token = raw.trim();
    if (token === '') continue;
    const exclude = token.startsWith('!');
    let pattern = exclude ? token.slice(1).trim() : token;
    if (pattern === '') continue;
    if (!pattern.startsWith('/') && !pattern.startsWith('*')) pattern = `/${pattern}`;
    const folder = pattern.replace(/\/+$/, '').replace(/\/\*$/, '');
    const hit = wildcard(pattern, norm, true, true) || (!folder.includes('*') && !folder.includes('?') && (lower(norm) === lower(folder) || lower(norm).startsWith(`${lower(folder)}/`)));
    if (hit) included = exclude ? false : true;
  }
  return included;
}

function ownerOf(owners: readonly string[], me: OwnershipMe): string | undefined {
  const logins = new Set(me.logins.map((l) => lower(stripAt(l))));
  const emails = new Set(me.emails.map(lower));
  const teams = new Set(me.teams.map((t) => lower(stripAt(t))));
  return owners.find((o) => {
    const k = lower(stripAt(o.trim()));
    return logins.has(k) || emails.has(k) || teams.has(k);
  });
}

/** Whether a rule names a team or group the user is not known to be in, while membership could not be read. */
const mayBeInUnreadableTeam = (owners: readonly string[], me: OwnershipMe): boolean => !me.teamsReadable && owners.some((o) => isTeamToken(o.trim()));

export function matchOwnership(rules: readonly OwnershipRule[], changedPaths: readonly string[], me: OwnershipMe): OwnershipResult {
  const codeowners = rules
    .filter((r) => r.source === 'codeowners')
    .sort((a, b) => b.order - a.order)
    .flatMap((r) => {
      const c = compileCodeowners(r.pattern);
      return c === null ? [] : [{ rule: r, c }];
    });
  const policies = rules.filter((r) => r.source === 'path-policy' && r.required).sort((a, b) => a.order - b.order);

  const owned: OwnedFile[] = [];
  const undecided: string[] = [];
  for (const path of changedPaths) {
    if (path === '' || path.length > MAX_PATH_LENGTH) continue;
    const parts = path.split('/').filter((s) => s !== '');

    // CODEOWNERS: the last matching rule decides, even when it names nobody.
    const decided = codeowners.find(({ c }) => matchesCodeowners(c, parts));
    if (decided !== undefined) {
      const owner = ownerOf(decided.rule.owners, me);
      if (owner !== undefined) owned.push({ path, rule: `CODEOWNERS rule ${decided.rule.order}`, pattern: decided.rule.pattern, via: 'codeowners', owner });
      else if (mayBeInUnreadableTeam(decided.rule.owners, me)) undecided.push(path);
      continue;
    }

    // Path policies: each required policy that matches may make the file the user's.
    let unsure = false;
    let found: OwnedFile | undefined;
    for (const policy of policies) {
      if (!matchesPolicy(policy.pattern, path)) continue;
      const owner = ownerOf(policy.owners, me);
      if (owner !== undefined) {
        found = { path, rule: `policy ${policy.order}`, pattern: policy.pattern, via: 'path-policy', owner };
        break;
      }
      if (mayBeInUnreadableTeam(policy.owners, me)) unsure = true;
    }
    if (found !== undefined) owned.push(found);
    else if (unsure) undecided.push(path);
  }
  return { owned, undecided };
}
