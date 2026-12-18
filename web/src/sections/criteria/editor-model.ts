// The editor's model (F17 T020): a criterion's condition as a tree the form edits, and the typed value each operator takes. Pure: no
// React, no I/O. The service's validator stays the judge of what is saved; this only keeps the form from offering what no
// operator accepts, and carries what it cannot show (a value from a parameter or a setting, a shape it does not know) through
// untouched, so opening a criterion and saving it never loses part of it.
import type { CriteriaFact, CriteriaFactsResponse, CriterionDto } from '@prdash/shared';

/** The limits the service enforces on a condition (`LIMITS` in the criteria schema). The form stops at them; the service still checks. */
export const LIMITS = { depth: 8, nodes: 64 } as const;

/** A condition as stored: the shapes of the criteria language, kept as plain JSON. */
export type Cond = Record<string, unknown>;
export type Fact = CriteriaFact;
export type Operator = CriteriaFactsResponse['operators'][number];

/** One step down the tree: a key (`all`, `any`, `not`, `anyFile`, ...) or an index into an `all` or `any` list. */
export type Step = string | number;
export type Path = readonly Step[];

export type NodeKind = 'all' | 'any' | 'not' | 'anyFile' | 'allFiles' | 'noFile' | 'test' | 'other';
export const FILE_QUANTIFIERS = ['anyFile', 'allFiles', 'noFile'] as const;

const isRec = (v: unknown): v is Cond => typeof v === 'object' && v !== null && !Array.isArray(v);

export function kindOf(node: unknown): NodeKind {
  if (!isRec(node)) return 'other';
  for (const k of ['all', 'any'] as const) if (Array.isArray(node[k])) return k;
  for (const k of ['not', ...FILE_QUANTIFIERS] as const) if (k in node) return k;
  if ('fact' in node) return 'test';
  return 'other';
}

/** The children of a node with the step to each. */
export function childrenOf(node: unknown): { step: Step[]; node: unknown }[] {
  if (!isRec(node)) return [];
  const kind = kindOf(node);
  if (kind === 'all' || kind === 'any') return (node[kind] as unknown[]).map((n, i) => ({ step: [kind, i], node: n }));
  if (kind === 'not' || kind === 'anyFile' || kind === 'allFiles' || kind === 'noFile') return [{ step: [kind], node: node[kind] }];
  return [];
}

export function getAt(tree: unknown, path: Path): unknown {
  let here = tree;
  for (const step of path) {
    if (typeof step === 'number') here = Array.isArray(here) ? (here as unknown[])[step] : undefined;
    else here = isRec(here) ? here[step] : undefined;
  }
  return here;
}

/** The tree with the node at `path` replaced (a copy; the input is not touched). */
export function setAt(tree: unknown, path: Path, next: unknown): unknown {
  const [step, ...rest] = path;
  if (step === undefined) return next;
  if (typeof step === 'number') {
    const list = (Array.isArray(tree) ? tree : []) as unknown[];
    return list.map((x, i) => (i === step ? setAt(x, rest, next) : x));
  }
  const rec = isRec(tree) ? tree : {};
  return { ...rec, [step]: setAt(rec[step], rest, next) };
}

/** The path as the service writes it in an issue (`when.all[1].value`), so an issue can be put under its condition. */
export function pathKey(path: Path): string {
  return `when${path.map((s) => (typeof s === 'number' ? `[${s}]` : `.${s}`)).join('')}`;
}

/** Every node's path, parents first. */
export function allPaths(tree: unknown, at: Path = []): Path[] {
  return [at, ...childrenOf(tree).flatMap((c) => allPaths(c.node, [...at, ...c.step]))];
}

/** How many nodes and how deep (the root is depth 1), counted as the service counts them. */
export function sizeOf(tree: unknown): { nodes: number; depth: number } {
  const walk = (n: unknown, d: number): { nodes: number; depth: number } =>
    childrenOf(n).reduce((acc, c) => {
      const s = walk(c.node, d + 1);
      return { nodes: acc.nodes + s.nodes, depth: Math.max(acc.depth, s.depth) };
    }, { nodes: 1, depth: d });
  return walk(tree, 1);
}

// ---- Facts and operators ----

const NUMBER_TYPES = ['int', 'duration', 'ratio'];

/** The plain words for each operator; one the service adds later shows by its own name. */
export const OPERATOR_WORDS: Readonly<Record<string, string>> = {
  eq: 'is',
  in: 'is one of',
  lt: 'is below',
  lte: 'is at most',
  gt: 'is above',
  gte: 'is at least',
  between: 'is between',
  containsAny: 'has any of',
  containsAll: 'has all of',
  isEmpty: 'is empty or not',
  count: 'has a number of entries',
  glob: 'matches',
};
export const operatorWord = (op: string): string => OPERATOR_WORDS[op] ?? op;

export const operatorsFor = (fact: Fact | undefined, ops: readonly Operator[]): Operator[] => (fact === undefined ? [] : ops.filter((o) => o.appliesTo.includes(fact.type)));

/** The units a duration is written in. */
export const DURATION_UNITS = ['minutes', 'hours', 'days', 'businessDays'] as const;
export const UNIT_WORDS: Readonly<Record<string, string>> = { minutes: 'minutes', hours: 'hours', days: 'days', businessDays: 'business days' };
export const COUNT_COMPARATORS = ['eq', 'gt', 'gte', 'lt', 'lte'] as const;
export const COUNT_WORDS: Readonly<Record<string, string>> = { eq: 'exactly', gt: 'more than', gte: 'at least', lt: 'fewer than', lte: 'at most' };

/** What a value for a fact and operator looks like in the form. */
export type ValueShape = 'bool' | 'choice' | 'choices' | 'number' | 'numbers' | 'duration' | 'range' | 'durationRange' | 'text' | 'texts' | 'emptiness' | 'count';

export function shapeOf(fact: Fact | undefined, op: string): ValueShape | undefined {
  if (fact === undefined) return undefined;
  const t = fact.type;
  switch (op) {
    case 'eq':
      return t === 'bool' ? 'bool' : t === 'enum' ? 'choice' : t === 'duration' ? 'duration' : t === 'int' || t === 'ratio' ? 'number' : 'text';
    case 'in':
      return t === 'enum' ? 'choices' : t === 'int' ? 'numbers' : 'texts';
    case 'lt':
    case 'lte':
    case 'gt':
    case 'gte':
      return t === 'duration' ? 'duration' : 'number';
    case 'between':
      return t === 'duration' ? 'durationRange' : 'range';
    case 'containsAny':
    case 'containsAll':
    case 'glob':
      return 'texts';
    case 'isEmpty':
      return 'emptiness';
    case 'count':
      return 'count';
    default:
      return undefined;
  }
}

/** A value the person has not filled in yet. It never reaches the service: Save waits for it. */
export const BLANK: unique symbol = Symbol('blank');
export const isBlank = (v: unknown): boolean => v === BLANK;

/** The first value a new condition holds for a shape: one that is valid where there is a sensible one, blank where the person must choose. */
export function startValue(fact: Fact | undefined, op: string): unknown {
  const shape = shapeOf(fact, op);
  switch (shape) {
    case 'bool':
      return true;
    case 'choice':
      return fact?.enumValues?.[0] ?? BLANK;
    case 'choices':
      return fact?.enumValues?.[0] === undefined ? [] : [fact.enumValues[0]];
    case 'emptiness':
      return true;
    case 'count':
      return { gte: 1 };
    case 'duration':
      return { duration: 1, unit: 'days' };
    case 'durationRange':
      return [{ duration: 1, unit: 'days' }, { duration: 2, unit: 'days' }];
    case 'range':
      return [BLANK, BLANK];
    case 'texts':
    case 'numbers':
      return [];
    default:
      return BLANK;
  }
}

/** Whether a value has the shape the form edits; one that does not (a hand-written shape) is shown as it is and replaced only on request. */
export function fits(shape: ValueShape | undefined, value: unknown): boolean {
  if (isBlank(value)) return true;
  const num = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v);
  const dur = (v: unknown): boolean => isRec(v) && typeof v['duration'] === 'number' && typeof v['unit'] === 'string' && Object.keys(v).length === 2;
  switch (shape) {
    case 'bool':
    case 'emptiness':
      return typeof value === 'boolean';
    case 'choice':
    case 'text':
      return typeof value === 'string';
    case 'number':
      return num(value);
    case 'choices':
    case 'texts':
      return Array.isArray(value) && value.every((v) => typeof v === 'string') ? true : typeof value === 'string' && shape === 'texts';
    case 'numbers':
      return Array.isArray(value) && value.every(num);
    case 'duration':
      return dur(value) || num(value);
    case 'range':
      return Array.isArray(value) && value.length === 2 && value.every((v) => num(v) || isBlank(v));
    case 'durationRange':
      return Array.isArray(value) && value.length === 2 && value.every(dur);
    case 'count':
      return isRec(value) && Object.keys(value).length === 1 && COUNT_COMPARATORS.some((k) => num(value[k]));
    default:
      return false;
  }
}

/** A value that is not typed in the form: it comes from a parameter or a setting. */
export const isReference = (v: unknown): v is { param: string } | { setting: string } => isRec(v) && Object.keys(v).length === 1 && ('param' in v || 'setting' in v);
export const isParamValue = (v: unknown): v is { param: string } => isRec(v) && Object.keys(v).length === 1 && typeof v['param'] === 'string';
export const isSettingValue = (v: unknown): v is { setting: string } => isRec(v) && Object.keys(v).length === 1 && typeof v['setting'] === 'string';

/**
 * A condition after its fact is changed: the operator stays when the new fact takes it (and the value when its shape is the same),
 * else the first operator the fact takes, with that operator's starting value.
 */
export function withFact(test: Cond, before: Fact | undefined, fact: Fact | undefined, ops: readonly Operator[]): Cond {
  const id = fact?.id ?? String(test['fact']);
  const taken = operatorsFor(fact, ops);
  const op = typeof test['op'] === 'string' && taken.some((o) => o.op === test['op']) ? test['op'] : (taken[0]?.op ?? String(test['op']));
  const keep = op === test['op'] && shapeOf(fact, op) === shapeOf(before, op) && fits(shapeOf(fact, op), test['value']) && !(shapeOf(fact, op) === 'choice' && fact?.enumValues?.includes(String(test['value'])) !== true);
  return { ...test, fact: id, op, value: keep ? test['value'] : startValue(fact, op) };
}

/** The condition after its operator is changed: the value stays when the shape is the same, else the new operator's starting value. */
export function withOperator(test: Cond, fact: Fact | undefined, op: string): Cond {
  const before = shapeOf(fact, String(test['op']));
  const after = shapeOf(fact, op);
  return { ...test, op, value: before === after && fits(after, test['value']) ? test['value'] : startValue(fact, op) };
}

/** A new, valid-looking condition on a fact: its first operator and that operator's starting value. */
export function newTest(fact: Fact, ops: readonly Operator[]): Cond {
  const op = operatorsFor(fact, ops)[0]?.op ?? 'eq';
  return { fact: fact.id, op, value: startValue(fact, op) };
}

// ---- The whole draft ----

/** Whether two criteria are the same as the service would store them (the draft is not "changed" by reordering nothing). */
export const sameCriterion = (a: CriterionDto, b: CriterionDto): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The paths of tests that still hold a blank value, in tree order: Save waits until there are none. */
export function blanks(tree: unknown): Path[] {
  return allPaths(tree).filter((p) => {
    const n = getAt(tree, p);
    if (kindOf(n) !== 'test') return false;
    const v = (n as Cond)['value'];
    return isBlank(v) || (Array.isArray(v) && v.some(isBlank));
  });
}

/** A copy fit to send: blanks cannot be sent (Save waits for them), so none are left in the copy. */
export function toWire(c: CriterionDto): CriterionDto {
  return JSON.parse(JSON.stringify(c)) as CriterionDto;
}

/** The deepest node an issue's path (`when.all[1].value`) points into, so the issue can be shown under that condition. */
export function ownerOf(issuePath: string, tree: unknown): Path | undefined {
  let best: Path | undefined;
  let bestLen = -1;
  for (const p of allPaths(tree)) {
    const key = pathKey(p);
    const rest = issuePath.slice(key.length);
    if (issuePath.startsWith(key) && (rest === '' || rest.startsWith('.') || rest.startsWith('[')) && key.length > bestLen) {
      best = p;
      bestLen = key.length;
    }
  }
  return best;
}

/** The facts grouped for the picker by the word before the dot (`size`, `ai`), plain ones together; the order of the catalogue is kept. */
export function groupFacts(facts: readonly Fact[]): { group: string; facts: Fact[] }[] {
  const out: { group: string; facts: Fact[] }[] = [];
  for (const f of facts) {
    const group = f.id.includes('.') ? (f.id.split('.')[0] as string) : 'pr';
    const found = out.find((g) => g.group === group);
    if (found === undefined) out.push({ group, facts: [f] });
    else found.facts.push(f);
  }
  return out;
}

export const GROUP_WORDS: Readonly<Record<string, string>> = {
  pr: 'Pull request',
  workItem: 'Linked work item',
  size: 'Size',
  checks: 'Checks',
  approvals: 'Approvals',
  reviewers: 'Reviewers',
  review: 'Review state',
  threads: 'Threads',
  mentions: 'Mentions',
  author: 'Author',
  file: 'Each file',
  content: 'Content check',
  wait: 'Waiting',
  readiness: 'Readiness',
  risk: 'Risk',
  fastPath: 'Fast path',
  ai: 'AI (advisory)',
};
export const groupWord = (g: string): string => GROUP_WORDS[g] ?? `${g[0]?.toUpperCase() ?? ''}${g.slice(1)}`;

export const isNumberType = (t: string): boolean => NUMBER_TYPES.includes(t);
