import { useMemo } from 'react';
import type { CriteriaIssue } from '@prdash/shared';
import { Button } from '../../ui/index.js';
import { FactPicker } from './FactPicker.js';
import { Field, ValueInput } from './ValueInput.js';
import {
  allPaths,
  childrenOf,
  fits,
  getAt,
  isParamValue,
  isSettingValue,
  kindOf,
  operatorWord,
  operatorsFor,
  pathKey,
  shapeOf,
  startValue,
  withFact,
  withOperator,
  type Cond,
  type Fact,
  type NodeKind,
  type Operator,
  type Path,
} from './editor-model.js';

export interface ConditionsContext {
  facts: readonly Fact[];
  operators: readonly Operator[];
  disabled: boolean;
  /** The issues of a refused save, by the condition they belong to (`pathKey`). */
  issues: ReadonlyMap<string, readonly CriteriaIssue[]>;
  /** The floors by id, so an issue that names one can say what it protects. */
  floorText: (id: string) => string | undefined;
  /** Replace the node at `path`. */
  change: (path: Path, next: unknown) => void;
}

const GROUP_WORDS: Partial<Record<NodeKind, string>> = {
  all: 'All of these',
  any: 'Any of these',
  not: 'Not this',
  anyFile: 'Any changed file where',
  allFiles: 'Every changed file where',
  noFile: 'No changed file where',
};

export function IssueList({ issues, floorText }: { issues: readonly CriteriaIssue[] | undefined; floorText: (id: string) => string | undefined }) {
  if (issues === undefined || issues.length === 0) return null;
  return (
    <ul className="crit-issues">
      {issues.map((i) => (
        <li key={`${i.path}:${i.message}`} className="crit-note" data-tone="problem">
          {i.message}
          {i.floor === undefined ? null : <strong> Floor: {floorText(i.floor) ?? i.floor}</strong>}
        </li>
      ))}
    </ul>
  );
}

function Leaf({ path, node, number, inFile, ctx }: { path: Path; node: Cond; number: number; inFile: boolean; ctx: ConditionsContext }) {
  const fact = ctx.facts.find((f) => f.id === node['fact']);
  const op = String(node['op']);
  const taken = operatorsFor(fact, ctx.operators);
  const value = node['value'];
  const shape = shapeOf(fact, op);
  const here = ctx.issues.get(pathKey(path));
  const set = (next: Cond): void => ctx.change(path, next);
  return (
    <li className="crit-leaf" data-invalid={here === undefined ? undefined : true}>
      <div role="group" aria-label={`Condition ${number}`} className="crit-leaf__body">
      <FactPicker facts={ctx.facts} value={String(node['fact'])} disabled={ctx.disabled} inFile={inFile} onChange={(id) => set(withFact(node, fact, ctx.facts.find((f) => f.id === id), ctx.operators))} />
      <Field label="Operator">
        <select value={op} disabled={ctx.disabled} onChange={(e) => set(withOperator(node, fact, e.target.value))}>
          {taken.some((o) => o.op === op) ? null : <option value={op}>{operatorWord(op)}{fact === undefined ? '' : ' (not for this fact)'}</option>}
          {taken.map((o) => (
            <option key={o.op} value={o.op}>
              {operatorWord(o.op)}
            </option>
          ))}
        </select>
      </Field>
      <div className="crit-value">
        {isParamValue(value) ? (
          <p className="crit-hint">
            Uses the parameter <code>{value.param}</code>.{' '}
            {ctx.disabled ? null : <Button onClick={() => set({ ...node, value: startValue(fact, op) })}>Use a fixed value</Button>}
          </p>
        ) : isSettingValue(value) ? (
          <p className="crit-hint">
            Uses the setting <code>{value.setting}</code>.{' '}
            {ctx.disabled ? null : <Button onClick={() => set({ ...node, value: startValue(fact, op) })}>Use a fixed value</Button>}
          </p>
        ) : fits(shape, value) ? (
          <ValueInput fact={fact} op={op} shape={shape} value={value} disabled={ctx.disabled} onChange={(v) => set({ ...node, value: v })} />
        ) : (
          <p className="crit-hint">
            This value is written in a form the editor does not show: <code>{JSON.stringify(value) ?? 'nothing'}</code>.{' '}
            {ctx.disabled || shape === undefined ? null : <Button onClick={() => set({ ...node, value: startValue(fact, op) })}>Replace it</Button>}
          </p>
        )}
      </div>
      <IssueList issues={here} floorText={ctx.floorText} />
      </div>
    </li>
  );
}

function Branch({ path, node, numbers, inFile, ctx }: { path: Path; node: unknown; numbers: ReadonlyMap<string, number>; inFile: boolean; ctx: ConditionsContext }) {
  const kind = kindOf(node);
  const key = pathKey(path);
  if (kind === 'test') return <Leaf path={path} node={node as Cond} number={numbers.get(key) ?? 0} inFile={inFile} ctx={ctx} />;
  const here = ctx.issues.get(key);
  if (kind === 'other') {
    return (
      <li className="crit-group">
        <p className="crit-hint">This part of the condition is written in a form the editor does not show: <code>{JSON.stringify(node) ?? 'nothing'}</code>.</p>
        <IssueList issues={here} floorText={ctx.floorText} />
      </li>
    );
  }
  const inside = inFile || kind === 'anyFile' || kind === 'allFiles' || kind === 'noFile';
  return (
    <li className="crit-group" data-kind={kind}>
      <p className="crit-group__title">{GROUP_WORDS[kind]}</p>
      <IssueList issues={here} floorText={ctx.floorText} />
      <ol className="crit-tree" aria-label={GROUP_WORDS[kind] ?? ''}>
        {childrenOf(node).map((c) => (
          <Branch key={pathKey([...path, ...c.step])} path={[...path, ...c.step]} node={c.node} numbers={numbers} inFile={inside} ctx={ctx} />
        ))}
      </ol>
    </li>
  );
}

/** The condition of a criterion as a tree of groups and tests the form edits in place. */
export function Conditions({ tree, ctx }: { tree: unknown; ctx: ConditionsContext }) {
  const numbers = useMemo(() => {
    const out = new Map<string, number>();
    for (const p of allPaths(tree)) if (kindOf(getAt(tree, p)) === 'test') out.set(pathKey(p), out.size + 1);
    return out;
  }, [tree]);
  return (
    <ol className="crit-tree crit-tree--root" aria-label="Conditions">
      <Branch path={[]} node={tree} numbers={numbers} inFile={false} ctx={ctx} />
    </ol>
  );
}
