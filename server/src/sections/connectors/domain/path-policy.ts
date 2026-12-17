import type { OwnershipRule } from '@prdash/contracts';

/**
 * Azure DevOps required-reviewer policies as ownership (F01 T012, Azure DevOps half). A policy lists path filters and the
 * reviewers it requires when a PR touches one. Each filter becomes a rule; all the rules of one policy share its `order`
 * (its place in the policy list). Unlike CODEOWNERS, every policy that matches applies, none overrides another:
 * `matchPathPolicies` returns them all.
 *
 * A filter is a path from the repository root, case-insensitive: `/src/Billing/*` (`*` crosses folders, `?` is one
 * character), an exact file, or a folder with `/*`. A filter starting with `!` removes what it matches from the policy.
 * A policy with no filters applies to every path (its one rule is `*`).
 */

const escape = (c: string): string => c.replace(/[.+^${}()|[\]\\]/g, '\\$&');

function compile(pattern: string): RegExp {
  const body = pattern.startsWith('/') ? pattern : `/${pattern}`;
  return new RegExp(`^${body.split('').map((c) => (c === '*' ? '.*' : c === '?' ? '.' : escape(c))).join('')}$`, 'i');
}

const compiled = new Map<string, RegExp>();
const test = (pattern: string, path: string): boolean => {
  let re = compiled.get(pattern);
  if (re === undefined) {
    re = compile(pattern);
    compiled.set(pattern, re);
  }
  return re.test(path);
};

/** The policies (one entry per `order`) that apply to `path`, in policy order, each with the rules that put it in play. */
export function matchPathPolicies(rules: readonly OwnershipRule[], path: string): { order: number; owners: readonly string[]; required: boolean }[] {
  const p = `/${path.replace(/^\/+/, '')}`;
  const byPolicy = new Map<number, OwnershipRule[]>();
  for (const r of rules) {
    if (r.source !== 'path-policy') continue;
    byPolicy.set(r.order, [...(byPolicy.get(r.order) ?? []), r]);
  }
  const out: { order: number; owners: readonly string[]; required: boolean }[] = [];
  for (const [order, group] of [...byPolicy].sort((a, b) => a[0] - b[0])) {
    const included = group.filter((r) => !r.pattern.startsWith('!'));
    const excluded = group.filter((r) => r.pattern.startsWith('!'));
    if (!included.some((r) => test(r.pattern, p))) continue;
    if (excluded.some((r) => test(r.pattern.slice(1), p))) continue;
    const first = included[0] as OwnershipRule;
    out.push({ order, owners: first.owners, required: first.required });
  }
  return out;
}
