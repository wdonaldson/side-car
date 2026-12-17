// The evaluator (ADR-0014, F17 T003): three-valued logic over a compiled criterion. A criterion matches only on `true`.
//
//   all: false if any child is false; else true if all are true; else unknown.     any: the dual.     not: false <-> true, unknown stays.
//   anyFile: true if any file is true; else unknown if any is unknown; else false (including no files).
//   allFiles: false if any file is false; else unknown if any is unknown; else true, but a PR with no files is false
//             ("every file is a doc" is not a reason to put a PR with no files on the fast path).
//   noFile: not anyFile.
//
// A fact that is `unknown` or absent makes its leaf `unknown`. The `files` fact is a list of per-file records keyed by the
// per-file fact ids (`file.path`, `file.kind`, ...); inside a quantifier a fact is read from the current file, outside from the
// snapshot. This is the hot path (500 PRs by every criterion in under 50 ms, AC-F17-5.3): plain loops, no allocation per node.

import type { FactSnapshot, Tri } from '@prdash/contracts';
import type { Compiled, Node } from './compile.js';

type Facts = Pick<FactSnapshot, 'get'>;
type FileRecord = Record<string, unknown>;

export function evalNode(n: Node, s: Facts, file: FileRecord | undefined): Tri {
  switch (n.kind) {
    case 'fact': {
      const v = file !== undefined ? file[n.fact] : s.get(n.fact);
      return n.test(v);
    }
    case 'all': {
      let unknown = false;
      for (const c of n.children) {
        const r = evalNode(c, s, file);
        if (r === false) return false;
        if (r === 'unknown') unknown = true;
      }
      return unknown ? 'unknown' : true;
    }
    case 'any': {
      let unknown = false;
      for (const c of n.children) {
        const r = evalNode(c, s, file);
        if (r === true) return true;
        if (r === 'unknown') unknown = true;
      }
      return unknown ? 'unknown' : false;
    }
    case 'not': {
      const r = evalNode(n.child, s, file);
      return r === 'unknown' ? 'unknown' : !r;
    }
    case 'file': {
      const files = s.get('files');
      if (!Array.isArray(files)) return 'unknown';
      let sawTrue = false;
      let sawFalse = false;
      let sawUnknown = false;
      for (const f of files as unknown[]) {
        const r = evalNode(n.child, s, typeof f === 'object' && f !== null ? (f as FileRecord) : {});
        if (r === true) sawTrue = true;
        else if (r === false) sawFalse = true;
        else sawUnknown = true;
        // A quantifier is settled as soon as one file decides it.
        if (n.q === 'allFiles' && sawFalse) return false;
        if (n.q !== 'allFiles' && sawTrue) return n.q === 'anyFile';
      }
      if (n.q === 'allFiles') return files.length === 0 ? false : sawUnknown ? 'unknown' : true;
      // anyFile / noFile with no file true:
      const any: Tri = sawUnknown ? 'unknown' : false;
      return n.q === 'anyFile' ? any : any === 'unknown' ? 'unknown' : true;
    }
  }
}

/** The criterion's answer for one PR snapshot. */
export const evaluate = (c: Compiled, s: Facts): Tri => evalNode(c.root, s, undefined);

export const matches = (answer: Tri): boolean => answer === true;
