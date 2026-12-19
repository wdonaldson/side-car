// The explainer (ADR-0014, F17 T004): for one PR and one compiled criterion, the `Trace` that answers "why". It shows the
// minimal satisfying subtree: every child of an `all`; for an `any` that matched, the first child that did (when none did,
// every child, so the person sees what was missing); the child of a `not`; and for a file quantifier the count and the first
// file that decided it. Each leaf is the fact's label and the operator's template with the PR's value and a pass, fail or
// unknown (an unknown says why). The same function feeds the card's reason popover, the view header link and the editor
// preview. On demand only: evaluation never builds a trace. Text is built from labels, templates and fact values; a fact value
// can be PR text (a branch, a path, a label), so the UI shows it as text and never as markup. Pure.

import type { FactDefinition, FactSnapshot, Tri, Trace } from '@prdash/contracts';
import { FACT_CATALOGUE } from './catalogue.js';
import type { Compiled, Node } from './compile.js';
import { operator } from './operators.js';

export interface ExplainContext {
  /** Defaults to the built-in catalogue. */
  catalogue?: ReadonlyMap<string, FactDefinition>;
  /** Facts no provider fills yet: an unknown among them says "not available yet". */
  unavailable?: ReadonlySet<string>;
}

const DEFAULT_CATALOGUE = new Map(FACT_CATALOGUE.map((f) => [f.id, f]));
const PLATFORM_NAME: Record<string, string> = { github: 'GitHub', ado: 'Azure DevOps' };
const HOUR = 3_600_000;

function duration(ms: number): string {
  if (ms < HOUR) return `${Math.round(ms / 60_000)} minutes`;
  if (ms < 48 * HOUR) return `${Number((ms / HOUR).toFixed(1))} hours`;
  return `${Number((ms / (24 * HOUR)).toFixed(1))} days`;
}

/** A value as the explanation shows it. */
export function describeValue(v: unknown, def?: FactDefinition): string {
  if (v === 'unknown' || v === undefined) return 'unknown';
  if (v === null || v === '') return 'empty';
  if (Array.isArray(v)) return v.length === 0 ? 'none' : v.map((x) => describeValue(x)).join(', ');
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (typeof v === 'number') return def?.type === 'duration' ? duration(v) : def?.type === 'ratio' ? String(Number(v.toFixed(2))) : String(v);
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

const factOf = (f: unknown): Record<string, unknown> => (typeof f === 'object' && f !== null ? (f as Record<string, unknown>) : {});

export function explain(c: Compiled, s: Pick<FactSnapshot, 'get'>, ctx: ExplainContext = {}): Trace {
  const catalogue = ctx.catalogue ?? DEFAULT_CATALOGUE;
  const platform = s.get('platform');

  const whyUnknown = (n: Extract<Node, { kind: 'fact' }>, def: FactDefinition | undefined): string => {
    if (n.unresolved !== undefined) return `the setting ${n.unresolved} has no value yet`;
    if (def === undefined) return `${n.fact} is not in the fact catalogue`;
    if ((platform === 'github' || platform === 'ado') && !def.platforms.includes(platform)) return `${PLATFORM_NAME[platform]} does not have ${def.label.toLowerCase()}`;
    if (ctx.unavailable?.has(n.fact) === true) return `${def.label.toLowerCase()} is not available yet`;
    return `${def.label.toLowerCase()} is not known for this PR`;
  };

  const walk = (n: Node, fact: (id: string) => unknown, files: unknown): Trace => {
    switch (n.kind) {
      case 'fact': {
        const def = catalogue.get(n.fact);
        const label = def?.label ?? n.fact;
        const o = operator(n.op);
        const value = fact(n.fact);
        const result = n.test(value);
        const wanted = n.unresolved !== undefined ? `{${n.unresolved}}` : describeValue(n.value, def);
        const sentence = (o?.template ?? '{label} {value}').replace('{label}', label).replace('{value}', wanted);
        const text = result === 'unknown' ? `${sentence}: unknown, ${whyUnknown(n, def)}` : `${sentence} (it is ${describeValue(value, def)})`;
        return { node: n.path, result, facts: { [n.fact]: value === undefined ? 'unknown' : value }, text };
      }
      case 'not': {
        const child = walk(n.child, fact, files);
        const result: Tri = child.result === 'unknown' ? 'unknown' : !child.result;
        return { node: n.path, result, facts: child.facts, text: result === 'unknown' ? 'Not: unknown' : result ? 'None of these holds' : 'This holds, so the condition fails', children: [child] };
      }
      case 'all': {
        const children = n.children.map((x) => walk(x, fact, files));
        const result: Tri = children.some((x) => x.result === false) ? false : children.every((x) => x.result === true) ? true : 'unknown';
        const met = children.filter((x) => x.result === true).length;
        return { node: n.path, result, facts: merge(children), text: `${result === true ? 'Every' : 'Not every'} condition holds (${met} of ${children.length})`, children };
      }
      case 'any': {
        const all = n.children.map((x) => walk(x, fact, files));
        const firstTrue = all.find((x) => x.result === true);
        const result: Tri = firstTrue !== undefined ? true : all.every((x) => x.result === false) ? false : 'unknown';
        const children = firstTrue !== undefined ? [firstTrue] : all;
        return { node: n.path, result, facts: merge(children), text: result === true ? 'At least one condition holds' : `None of the ${all.length} conditions holds`, children };
      }
      case 'file': {
        if (files === 'unknown' || !Array.isArray(files)) {
          return { node: n.path, result: 'unknown', facts: { files: 'unknown' }, text: `${QUANT[n.q]}: unknown, the changed files are not known for this PR` };
        }
        const each = files.map((f) => walk(n.child, (id) => factOf(f)[id], undefined));
        const holds = each.filter((x) => x.result === true).length;
        const answer = (() => {
          const any: Tri = each.some((x) => x.result === true) ? true : each.every((x) => x.result === false) ? false : 'unknown';
          if (n.q === 'anyFile') return any;
          if (n.q === 'noFile') return any === 'unknown' ? 'unknown' : !any;
          return each.length === 0 ? false : each.some((x) => x.result === false) ? false : each.every((x) => x.result === true) ? true : 'unknown';
        })();
        const decider = n.q === 'allFiles' ? (answer === false ? each.find((x) => x.result === false) : undefined) : n.q === 'anyFile' ? (answer === true ? each.find((x) => x.result === true) : undefined) : answer === false ? each.find((x) => x.result === true) : undefined;
        const count = `${holds} of ${each.length} files`;
        return { node: n.path, result: answer as Tri, facts: { files: `${each.length} files` }, text: `${QUANT[n.q]} (${count})`, ...(decider === undefined ? {} : { children: [decider] }) };
      }
    }
  };

  return walk(c.root, (id) => s.get(id), s.get('files'));
}

const QUANT = { anyFile: 'At least one changed file matches', allFiles: 'Every changed file matches', noFile: 'No changed file matches' } as const;

function merge(children: readonly Trace[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const c of children) Object.assign(out, c.facts);
  return out;
}

/** A trace as the lines a client shows: depth first, each node's depth, verdict and text, cut at `max` lines and 400 characters a line. */
export function traceLines(t: Trace, max = 80): { depth: number; result: 'true' | 'false' | 'unknown'; text: string; floor?: string }[] {
  const out: { depth: number; result: 'true' | 'false' | 'unknown'; text: string; floor?: string }[] = [];
  const walk = (n: Trace, depth: number): void => {
    if (out.length >= max) return;
    out.push({ depth: Math.min(depth, 12), result: n.result === true ? 'true' : n.result === false ? 'false' : 'unknown', text: n.text.slice(0, 400), ...(n.floor === undefined ? {} : { floor: n.floor.slice(0, 60) }) });
    for (const c of n.children ?? []) walk(c, depth + 1);
  };
  walk(t, 0);
  return out;
}
