// The scope the criteria panel is showing (F17 T022): Global, or a source, org or repo that may override a criterion's `enabled` and
// `params`. The address carries it as `scope=global` or `scope=<level>:<key>` (`scope=repo:gh:github.com/acme/api`), the form F11's
// scope picker will hand over; a malformed value is read as Global, never guessed.

import type { CriteriaScope } from '@prdash/shared';

export type Scope = CriteriaScope;
export const GLOBAL_SCOPE: Scope = { level: 'global', key: 'global' };
export const SCOPE_LEVELS = ['source', 'org', 'repo'] as const;

export const isGlobal = (s: Scope): boolean => s.level === 'global';
export const sameScope = (a: Scope, b: Scope): boolean => a.level === b.level && a.key === b.key;

/** `scope=` as the address carries it. */
export function scopeToAddress(s: Scope): string {
  return isGlobal(s) ? 'global' : `${s.level}:${s.key}`;
}

export function scopeFromAddress(text: string | undefined): Scope {
  if (text === undefined || text === '' || text === 'global') return GLOBAL_SCOPE;
  const at = text.indexOf(':');
  const level = at < 0 ? '' : text.slice(0, at);
  const key = at < 0 ? '' : text.slice(at + 1);
  return (SCOPE_LEVELS as readonly string[]).includes(level) && key !== '' ? { level: level as Scope['level'], key } : GLOBAL_SCOPE;
}

const LEVEL_WORDS: Readonly<Record<string, string>> = { global: 'Global', source: 'Source', org: 'Org', repo: 'Repo' };
/** In words: "Global", "Repo gh:github.com/acme/api". */
export const scopeWords = (s: Scope): string => (isGlobal(s) ? 'Global' : `${LEVEL_WORDS[s.level] ?? s.level} ${s.key}`);
