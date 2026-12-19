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
      return dur(value) || num(value) || (isRec(value) && isRec(value['duration']) && typeof value['duration']['param'] === 'string' && typeof value['unit'] === 'string');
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

// ---- Structure: groups, wrappers and the limits ----

export type GroupKind = 'all' | 'any';
export type WrapperKind = 'not' | 'anyFile' | 'allFiles' | 'noFile';

/** The path of the node that holds the node at `path` (a list child is two steps down, a single child one). */
export const parentPath = (path: Path): Path => (path.length === 0 ? path : typeof path[path.length - 1] === 'number' ? path.slice(0, -2) : path.slice(0, -1));

/** Why a tree cannot grow to this shape, or undefined when it can: the service refuses more than 8 deep or 64 nodes. */
export function limitProblem(tree: unknown): string | undefined {
  const s = sizeOf(tree);
  if (s.depth > LIMITS.depth) return `Conditions can nest ${LIMITS.depth} deep at most.`;
  if (s.nodes > LIMITS.nodes) return `A criterion can have ${LIMITS.nodes} conditions and groups at most.`;
  return undefined;
}

/** A group with a condition added at its end; a node that is not a group is wrapped in an `all` first. */
export function withAdded(tree: unknown, at: Path, add: unknown): unknown {
  const node = getAt(tree, at);
  const kind = kindOf(node);
  if (kind === 'all' || kind === 'any') return setAt(tree, at, { ...(node as Cond), [kind]: [...((node as Cond)[kind] as unknown[]), add] });
  return setAt(tree, at, { all: [node, add] });
}

/** The tree without the node at `path`. A group or wrapper left with nothing goes too; undefined when that would leave no condition at all. */
export function withoutNode(tree: unknown, at: Path): unknown | undefined {
  if (at.length === 0) return undefined;
  const parent = parentPath(at);
  const holder = getAt(tree, parent);
  const kind = kindOf(holder);
  if ((kind === 'all' || kind === 'any') && (holder as Cond)[kind] instanceof Array && ((holder as Cond)[kind] as unknown[]).length > 1) {
    const index = at[at.length - 1] as number;
    return setAt(tree, parent, { ...(holder as Cond), [kind]: ((holder as Cond)[kind] as unknown[]).filter((_, i) => i !== index) });
  }
  return withoutNode(tree, parent);
}

/** The node at `path` inside a new `not`, `all` or `any`. */
export function wrapped(tree: unknown, at: Path, kind: 'not' | GroupKind): unknown {
  const node = getAt(tree, at);
  return setAt(tree, at, kind === 'not' ? { not: node } : { [kind]: [node] });
}

/** Whether the node at `path` is a wrapper or a one-child group that can give way to its child. */
export function canUngroup(tree: unknown, at: Path): boolean {
  const node = getAt(tree, at);
  const kind = kindOf(node);
  return kind === 'not' || ((kind === 'all' || kind === 'any') && ((node as Cond)[kind] as unknown[]).length === 1);
}

/** The node at `path` replaced by its only child. */
export function ungrouped(tree: unknown, at: Path): unknown {
  const kids = childrenOf(getAt(tree, at));
  return kids.length === 1 ? setAt(tree, at, kids[0]?.node) : tree;
}

/** An `all` becomes an `any` and the other way round, with the same children. */
export function withGroupKind(tree: unknown, at: Path, kind: GroupKind): unknown {
  const node = getAt(tree, at) as Cond;
  const was = kindOf(node);
  if ((was !== 'all' && was !== 'any') || was === kind) return tree;
  return setAt(tree, at, { [kind]: node[was] });
}

/** The first fact worth starting a new condition on: one a source fills, outside a file condition; else the first there is. */
export function firstFact(facts: readonly Fact[], perFile: boolean): Fact | undefined {
  const own = facts.filter((f) => (f.perFile === true) === perFile);
  return own.find((f) => f.available && f.deprecated === undefined) ?? own[0];
}

// ---- Parameters ----

export interface ParamDef {
  type: string;
  default: unknown;
  min?: number;
  max?: number;
  enum?: unknown[];
}
export const PARAM_TYPES = ['integer', 'number', 'string', 'boolean', 'string[]'] as const;
export const PARAM_TYPE_WORDS: Readonly<Record<string, string>> = { integer: 'whole number', number: 'number', string: 'text', boolean: 'yes or no', 'string[]': 'list of text' };

export const paramsOf = (c: { params?: Record<string, unknown> | undefined }): Record<string, ParamDef> => (c.params ?? {}) as Record<string, ParamDef>;

/** Every condition that reads each parameter: `{param}` as a value or as the amount of a duration. */
export function paramUses(tree: unknown): Map<string, Path[]> {
  const out = new Map<string, Path[]>();
  for (const p of allPaths(tree)) {
    const n = getAt(tree, p);
    if (kindOf(n) !== 'test') continue;
    const v = (n as Cond)['value'];
    const names = new Set<string>();
    const look = (x: unknown): void => {
      if (isParamValue(x)) names.add(x.param);
      else if (isRec(x) && isRec(x['duration']) && typeof x['duration']['param'] === 'string') names.add(x['duration']['param']);
    };
    if (Array.isArray(v)) v.forEach(look);
    else look(v);
    for (const name of names) out.set(name, [...(out.get(name) ?? []), p]);
  }
  return out;
}

/** The parameter types a value of this shape can take from a parameter; none when the shape cannot be parameterised. */
export function paramTypesFor(shape: ValueShape | undefined): readonly string[] {
  switch (shape) {
    case 'number':
    case 'duration':
      return ['integer', 'number'];
    case 'bool':
    case 'emptiness':
      return ['boolean'];
    case 'choice':
    case 'text':
      return ['string'];
    case 'texts':
    case 'choices':
      return ['string[]'];
    default:
      return [];
  }
}

/** The value a parameter stands in for. */
export const paramValue = (shape: ValueShape | undefined, name: string, was: unknown): unknown =>
  shape === 'duration' ? { duration: { param: name }, unit: isRec(was) && typeof was['unit'] === 'string' ? was['unit'] : 'days' } : { param: name };

/** A parameter's starting default for its type: a blank for a number (the person gives it), the empty text or list, "no". */
export const startDefault = (type: string): unknown => (type === 'integer' || type === 'number' ? BLANK : type === 'boolean' ? false : type === 'string[]' ? [] : '');

/** Whether a name is fit to give a parameter: letters and digits, starting with a letter, and not taken. */
export const paramNameProblem = (name: string, taken: readonly string[]): string | undefined =>
  !/^[A-Za-z][A-Za-z0-9]{0,39}$/.test(name) ? 'Use letters and digits, starting with a letter (up to 40).' : taken.includes(name) ? 'There is a parameter with that name already.' : undefined;

/** The paths of tests, and the names of parameters, that still hold a blank: Save waits until there are none. */
export function unfilled(c: { when: unknown; params?: Record<string, unknown> | undefined }): { conditions: Path[]; params: string[] } {
  return {
    conditions: blanks(c.when),
    params: Object.entries(paramsOf(c)).filter(([, d]) => isBlank(d.default) || isBlank(d.min) || isBlank(d.max)).map(([n]) => n),
  };
}

// ---- reading a version in words, and what differs from another (F17 T021) ----

/** One line of a criterion written out: how deep it sits and what it says. */
export interface Line {
  depth: number;
  text: string;
}

const valueWords = (v: unknown): string => {
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (Array.isArray(v)) return v.map(valueWords).join(', ');
  if (isRec(v)) {
    if (typeof v['param'] === 'string') return `parameter ${v['param']}`;
    if (typeof v['setting'] === 'string') return `setting ${v['setting']}`;
    if ('duration' in v) {
      const amount = isRec(v['duration']) && typeof v['duration']['param'] === 'string' ? `parameter ${v['duration']['param']}` : valueWords(v['duration']);
      return `${amount} ${UNIT_WORDS[String(v['unit'])] ?? String(v['unit'])}`;
    }
    if ('min' in v || 'max' in v) return `${valueWords(v['min'])} to ${valueWords(v['max'])}`;
    return Object.entries(v).map(([k, x]) => `${k} ${valueWords(x)}`).join(', ');
  }
  return v === undefined || v === null ? 'nothing' : String(v);
};

const GROUP_LINES: Readonly<Record<string, string>> = {
  all: 'All of these',
  any: 'Any of these',
  not: 'Not this',
  anyFile: 'Any changed file where',
  allFiles: 'Every changed file where',
  noFile: 'No changed file where',
};

/**
 * A criterion in words, one line each: its name, state and conditions (a fact by its label, the operator in plain words, the value as
 * the form shows it) and its parameters. Used to read an old version beside the current one; the lines are plain text.
 */
export function describeCriterion(c: CriterionDto, facts: readonly Fact[]): Line[] {
  const label = (id: string): string => facts.find((f) => f.id === id)?.label ?? id;
  const out: Line[] = [{ depth: 0, text: `Name: ${c.label}` }];
  if (c.description !== undefined && c.description !== '') out.push({ depth: 0, text: `Description: ${c.description}` });
  out.push({ depth: 0, text: `Status: ${c.enabled ? 'on' : 'off'}` });
  const walk = (n: unknown, depth: number): void => {
    const kind = kindOf(n);
    if (kind === 'test' && isRec(n)) out.push({ depth, text: `${label(String(n['fact']))} ${operatorWord(String(n['op']))} ${valueWords(n['value'])}` });
    else if (kind === 'other') out.push({ depth, text: `A condition the editor does not show: ${JSON.stringify(n) ?? 'nothing'}` });
    else {
      out.push({ depth, text: GROUP_LINES[kind] ?? kind });
      for (const ch of childrenOf(n)) walk(ch.node, depth + 1);
    }
  };
  walk(c.when, 0);
  for (const [name, d] of Object.entries(paramsOf(c))) {
    const limits = [d.min === undefined ? '' : `from ${String(d.min)}`, d.max === undefined ? '' : `up to ${String(d.max)}`].filter(Boolean).join(' ');
    out.push({ depth: 0, text: `Parameter ${name}: ${PARAM_TYPE_WORDS[d.type] ?? d.type}, default ${valueWords(d.default)}${limits === '' ? '' : `, ${limits}`}` });
  }
  return out;
}

/** For each line of `mine`, whether `other` has no line like it (by depth and words): what is only here. Order does not matter, duplicates are counted. */
export function onlyHere(mine: readonly Line[], other: readonly Line[]): boolean[] {
  const left = new Map<string, number>();
  for (const l of other) left.set(`${String(l.depth)}|${l.text}`, (left.get(`${String(l.depth)}|${l.text}`) ?? 0) + 1);
  return mine.map((l) => {
    const k = `${String(l.depth)}|${l.text}`;
    const n = left.get(k) ?? 0;
    if (n === 0) return true;
    left.set(k, n - 1);
    return false;
  });
}
