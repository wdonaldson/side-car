// The evaluator (ADR-0014, F17 T003): three-valued logic over a compiled criterion. A criterion matches only on `true`.
//
//   all: false if any child is false; else true if all are true; else unknown.     any: the dual.     not: false <-> true, unknown stays.
//   anyFile: true if any file is true; else unknown if any is unknown; else false (including no files).
//   allFiles: false if any file is false; else unknown if any is unknown; else true, but a PR with no files is false
//             ("every file is a doc" is not a reason to put a PR with no files on the fast path).
//   noFile: not anyFile.
//
// A fact that is `unknown` or absent makes its leaf `unknown`. The `files` fact is a list of per-file records keyed by the
// per-file fact ids (`file.path`, `file.kind`, ...); inside a quantifier a fact is read from the current file, outside from the snapshot.

import type { FactSnapshot, Tri } from '@prdash/contracts';
import type { Compiled, Node } from './compile.js';

type Lookup = (fact: string) => unknown;

const and = (xs: readonly Tri[]): Tri => (xs.includes(false) ? false : xs.every((x) => x === true) ? true : 'unknown');
const or = (xs: readonly Tri[]): Tri => (xs.includes(true) ? true : xs.every((x) => x === false) ? false : 'unknown');
const flip = (x: Tri): Tri => (x === 'unknown' ? 'unknown' : !x);

export function evalNode(n: Node, fact: Lookup, files: unknown): Tri {
  switch (n.kind) {
    case 'all':
      return and(n.children.map((c) => evalNode(c, fact, files)));
    case 'any':
      return or(n.children.map((c) => evalNode(c, fact, files)));
    case 'not':
      return flip(evalNode(n.child, fact, files));
    case 'file': {
      if (files === 'unknown' || files === undefined || !Array.isArray(files)) return 'unknown';
      const each = files.map((f) => evalNode(n.child, (id) => (typeof f === 'object' && f !== null ? (f as Record<string, unknown>)[id] : undefined), undefined));
      if (n.q === 'anyFile') return or(each);
      if (n.q === 'noFile') return flip(or(each));
      return each.length === 0 ? false : and(each);
    }
    case 'fact':
      return n.test(fact(n.fact));
  }
}

/** The criterion's answer for one PR snapshot. */
export function evaluate(c: Compiled, s: Pick<FactSnapshot, 'get'>): Tri {
  return evalNode(c.root, (id) => s.get(id), s.get('files'));
}

export const matches = (answer: Tri): boolean => answer === true;
