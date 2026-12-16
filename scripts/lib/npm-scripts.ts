/**
 * The text an npm script runs, with every `npm run <other>` it calls replaced by that script's own text, so a check can
 * ask "does `npm run ci` run X?" however the script is split (`ci` is `ci:core` plus the browser tests).
 */
export function expandScript(scripts: Readonly<Record<string, string>>, name: string, seen: ReadonlySet<string> = new Set()): string {
  const body = scripts[name];
  if (body === undefined || seen.has(name)) return '';
  const next = new Set(seen).add(name);
  const nested = [...body.matchAll(/npm run ([\w:.-]+)/g)].map((m) => expandScript(scripts, m[1] as string, next));
  return [body, ...nested].join(' ');
}
