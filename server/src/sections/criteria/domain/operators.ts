// The criteria operators (ADR-0014, F17 T002). Each is a `CriteriaOperator`: it names the fact types it applies to, compiles
// a literal value once into a test, and has an explanation template. Three-valued: a fact that is `unknown` (or absent)
// answers `unknown`, never `true`; a fact of a type the operator does not take also answers `unknown` (the validator refuses
// such a criterion on save, so this is the second line). Values here are literals: `{param}`, `{setting}` and `{duration}`
// are resolved by the compiler before an operator sees them.
//
// There is no regular expression and no script. PR text reaches a criterion only through `containsAny` and `containsAll`
// with literal strings, and `glob` compiles literal patterns with the section's own linear-time matcher (glob.ts), which
// matches text and touches no file.

import { EXTENSION_CONTRACT_VERSION, type CriteriaOperator, type FactType, type Tri } from '@prdash/contracts';
import { MAX_PATTERN, compileGlob } from './glob.js';

type Test = (fact: unknown) => Tri;

const NUMBER: readonly FactType[] = ['int', 'duration', 'ratio'];
const SCALAR: readonly FactType[] = ['bool', 'int', 'duration', 'ratio', 'enum', 'string', 'ref'];
const LIST: readonly FactType[] = ['string[]', 'ref[]'];
const missing = (v: unknown): boolean => v === 'unknown' || v === undefined;
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const lower = (v: unknown): string => String(v).toLowerCase();
const list = (value: unknown, op: string): unknown[] => {
  if (!Array.isArray(value)) throw new Error(`${op} takes a list of values`);
  return value;
};
const strings = (value: unknown, op: string): string[] => {
  const l = list(value, op);
  if (l.length === 0 || !l.every((x) => typeof x === 'string' && x !== '')) throw new Error(`${op} takes a non-empty list of text values`);
  return l as string[];
};
const num = (value: unknown, op: string): number => {
  if (!isNumber(value)) throw new Error(`${op} takes a number`);
  return value;
};
const guard = (test: (fact: unknown) => boolean | undefined): Test => (fact) => {
  if (missing(fact)) return 'unknown';
  const r = test(fact);
  return r === undefined ? 'unknown' : r;
};

function make(op: string, appliesTo: readonly FactType[], template: string, compile: (value: unknown) => Test): CriteriaOperator {
  return { id: op, contract: 'criteria-operator', contractVersion: EXTENSION_CONTRACT_VERSION, op, appliesTo, template, compile };
}

const compare = (op: string, template: string, test: (fact: number, value: number) => boolean): CriteriaOperator =>
  make(op, NUMBER, template, (value) => {
    const v = num(value, op);
    return guard((f) => (isNumber(f) ? test(f, v) : undefined));
  });

/** The members of a text or list fact that a literal can be looked for in. Text is searched as a literal substring, a list by its elements. */
function contains(op: string, mode: 'any' | 'all', template: string): CriteriaOperator {
  return make(op, ['string', ...LIST], template, (value) => {
    const wanted = strings(value, op).map(lower);
    return guard((f) => {
      const has = (w: string): boolean | undefined => {
        if (typeof f === 'string') return f.toLowerCase().includes(w);
        if (Array.isArray(f)) return f.some((x) => lower(x) === w);
        return undefined;
      };
      const found = wanted.map(has);
      if (found.includes(undefined)) return undefined;
      return mode === 'any' ? found.includes(true) : found.every((x) => x === true);
    });
  });
}

const COUNT_KEYS = ['eq', 'gt', 'gte', 'lt', 'lte'] as const;
type CountKey = (typeof COUNT_KEYS)[number];
const COUNTS: Record<CountKey, (n: number, v: number) => boolean> = { eq: (n, v) => n === v, gt: (n, v) => n > v, gte: (n, v) => n >= v, lt: (n, v) => n < v, lte: (n, v) => n <= v };

export const OPERATORS: readonly CriteriaOperator[] = [
  make('eq', SCALAR, '{label} is {value}', (value) => {
    if (typeof value === 'object') throw new Error('eq takes a single value');
    return guard((f) => f === value);
  }),
  make('in', ['int', 'enum', 'string', 'ref'], '{label} is one of {value}', (value) => {
    const l = list(value, 'in');
    return guard((f) => l.includes(f));
  }),
  compare('lt', '{label} is below {value}', (f, v) => f < v),
  compare('lte', '{label} is at most {value}', (f, v) => f <= v),
  compare('gt', '{label} is above {value}', (f, v) => f > v),
  compare('gte', '{label} is at least {value}', (f, v) => f >= v),
  make('between', NUMBER, '{label} is between {value}', (value) => {
    const l = list(value, 'between');
    if (l.length !== 2 || !isNumber(l[0]) || !isNumber(l[1]) || l[0] > l[1]) throw new Error('between takes [low, high] numbers, low first');
    const [lo, hi] = l as [number, number];
    return guard((f) => (isNumber(f) ? f >= lo && f <= hi : undefined));
  }),
  contains('containsAny', 'any', '{label} has any of {value}'),
  contains('containsAll', 'all', '{label} has all of {value}'),
  make('isEmpty', ['string', 'ref', ...LIST, 'file-list'], '{label} is empty', (value) => {
    if (typeof value !== 'boolean') throw new Error('isEmpty takes true (it is empty) or false (it is not)');
    return (fact) => {
      if (missing(fact)) return 'unknown';
      const empty = fact === null || fact === '' || (Array.isArray(fact) && fact.length === 0);
      if (!(fact === null || typeof fact === 'string' || Array.isArray(fact))) return 'unknown';
      return empty === value;
    };
  }),
  make('count', [...LIST, 'file-list'], '{label} has {value} entries', (value) => {
    const keys = typeof value === 'object' && value !== null ? Object.keys(value) : [];
    const key = keys[0] as CountKey | undefined;
    const n = key === undefined ? undefined : (value as Record<string, unknown>)[key];
    if (keys.length !== 1 || key === undefined || !COUNT_KEYS.includes(key) || !isNumber(n)) throw new Error(`count takes one of ${COUNT_KEYS.map((k) => `{ ${k}: n }`).join(', ')}`);
    return guard((f) => (Array.isArray(f) ? COUNTS[key](f.length, n) : undefined));
  }),
  make('glob', ['string'], '{label} matches {value}', (value) => {
    // An empty list is a list the user has not filled yet (a parameter such as the chosen repos): it matches nothing.
    const patterns = typeof value === 'string' ? [value] : (list(value, 'glob').length === 0 ? [] : strings(value, 'glob'));
    if (patterns.some((p) => p === '' || p.length > MAX_PATTERN)) throw new Error(`glob patterns are 1 to ${MAX_PATTERN} characters`);
    const match = compileGlob(patterns);
    return guard((f) => (typeof f === 'string' ? match(f) : undefined));
  }),
];

const BY_OP = new Map(OPERATORS.map((o) => [o.op, o]));
export const operator = (op: string): CriteriaOperator | undefined => BY_OP.get(op);
export const operatorNames = (): ReadonlySet<string> => new Set(BY_OP.keys());

/** Why an operator would refuse this literal value, or null when it takes it. */
export function valueProblem(op: string, value: unknown): string | null {
  const o = BY_OP.get(op);
  if (o === undefined) return `"${op}" is not a registered operator`;
  try {
    o.compile(value);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}
