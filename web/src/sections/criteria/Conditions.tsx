import { useMemo } from 'react';
import type { CriteriaIssue } from '@prdash/shared';
import { Button, IconButton, Menu } from '../../ui/index.js';
import { FactPicker } from './FactPicker.js';
import { ReasonButton } from './ReasonButton.js';
import { Field, UnitSelect, ValueInput } from './ValueInput.js';
import {
  allPaths,
  canUngroup,
  childrenOf,
  firstFact,
  fits,
  getAt,
  isParamValue,
  isSettingValue,
  kindOf,
  limitProblem,
  newTest,
  operatorWord,
  operatorsFor,
  paramTypesFor,
  paramValue,
  pathKey,
  shapeOf,
  startValue,
  ungrouped,
  withAdded,
  withFact,
  withGroupKind,
  withOperator,
  withoutNode,
  wrapped,
  type Cond,
  type Fact,
  type GroupKind,
  type NodeKind,
  type Operator,
  type ParamDef,
  type Path,
} from './editor-model.js';

export interface ConditionsContext {
  facts: readonly Fact[];
  operators: readonly Operator[];
  disabled: boolean;
  /** The parameters the criterion declares, which a value can be taken from. */
  params: Readonly<Record<string, ParamDef>>;
  /** The issues of a refused save, by the condition they belong to (`pathKey`). */
  issues: ReadonlyMap<string, readonly CriteriaIssue[]>;
  /** The floors by id, so an issue that names one can say what it protects. */
  floorText: (id: string) => string | undefined;
  /** Replace the node at `path`. */
  change: (path: Path, next: unknown) => void;
  /** Replace the whole tree by what `edit` makes of it; nothing happens when it answers undefined. */
  edit: (make: (tree: unknown) => unknown) => void;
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

/** The actions on one node, as a menu; an item that cannot be done now says why in its own words. */
function NodeMenu({ name, path, tree, ctx }: { name: string; path: Path; tree: unknown; ctx: ConditionsContext }) {
  if (ctx.disabled) return null;
  const root = path.length === 0;
  const gone = withoutNode(tree, path);
  const wrap = (kind: 'not' | GroupKind): { disabled: boolean; label: string } => {
    const why = limitProblem(wrapped(tree, path, kind));
    const base = kind === 'not' ? 'Wrap in not' : kind === 'all' ? 'Wrap in all of these' : 'Wrap in any of these';
    return why === undefined ? { disabled: false, label: base } : { disabled: true, label: `${base} (${why})` };
  };
  const items = [
    { id: 'not', ...wrap('not'), onSelect: () => ctx.edit((t) => wrapped(t, path, 'not')) },
    { id: 'all', ...wrap('all'), onSelect: () => ctx.edit((t) => wrapped(t, path, 'all')) },
    { id: 'any', ...wrap('any'), onSelect: () => ctx.edit((t) => wrapped(t, path, 'any')) },
    ...(canUngroup(tree, path) ? [{ id: 'ungroup', label: 'Take it out of the group', disabled: false, onSelect: () => ctx.edit((t) => ungrouped(t, path)) }] : []),
    {
      id: 'remove',
      label: gone === undefined ? (root ? 'Remove (a criterion needs at least one condition)' : 'Remove (the last condition cannot be removed)') : 'Remove',
      disabled: gone === undefined,
      danger: true,
      onSelect: () => ctx.edit((t) => withoutNode(t, path)),
    },
  ];
  return (
    <Menu label={`Actions for ${name}`} items={items} trigger={(p) => <IconButton {...p} icon="more" label={`Actions for ${name}`} />} />
  );
}

function Leaf({ path, node, name, tree, inFile, ctx }: { path: Path; node: Cond; name: string; tree: unknown; inFile: boolean; ctx: ConditionsContext }) {
  const fact = ctx.facts.find((f) => f.id === node['fact']);
  const op = String(node['op']);
  const taken = operatorsFor(fact, ctx.operators);
  const value = node['value'];
  const shape = shapeOf(fact, op);
  const here = ctx.issues.get(pathKey(path));
  const set = (next: Cond): void => ctx.change(path, next);
  const fitting = Object.entries(ctx.params).filter(([, d]) => paramTypesFor(shape).includes(d.type));
  const param = isParamValue(value) ? value.param : shape === 'duration' && typeof value === 'object' && value !== null && typeof (value as { duration?: { param?: unknown } }).duration?.param === 'string' ? (value as { duration: { param: string } }).duration.param : undefined;
  const choice = param ?? '';
  const names = [...fitting.map(([n]) => n), ...(param !== undefined && !fitting.some(([n]) => n === param) ? [param] : [])];
  return (
    <li className="crit-leaf" data-invalid={here === undefined ? undefined : true}>
      <div role="group" aria-label={name} className="crit-leaf__body">
        <div className="crit-node-head">
          <strong>{name}</strong>
          <NodeMenu name={name} path={path} tree={tree} ctx={ctx} />
        </div>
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
          {names.length > 0 && !isSettingValue(value) ? (
            <Field label="Value from">
              <select
                value={choice}
                disabled={ctx.disabled}
                onChange={(e) => set({ ...node, value: e.target.value === '' ? startValue(fact, op) : paramValue(shape, e.target.value, value) })}
              >
                <option value="">A fixed value</option>
                {names.map((n) => (
                  <option key={n} value={n}>
                    Parameter {n}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
          {param !== undefined && shape === 'duration' ? (
            <UnitSelect value={String((value as { unit?: unknown }).unit ?? 'days')} disabled={ctx.disabled} onChange={(u) => set({ ...node, value: { ...(value as object), unit: u } })} />
          ) : null}
          {param !== undefined ? (
            <p className="crit-hint">
              The parameter <code>{param}</code> is set under Parameters{ctx.params[param] === undefined ? ', and is not declared' : ''}.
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

const QUANTIFIERS = [
  { id: 'anyFile', label: 'Any changed file where' },
  { id: 'allFiles', label: 'Every changed file where' },
  { id: 'noFile', label: 'No changed file where' },
] as const;

/** Adding to a group: a condition, or a group (with one condition in it to start). */
function AddRow({ path, tree, ctx }: { path: Path; tree: unknown; ctx: ConditionsContext }) {
  if (ctx.disabled) return null;
  const outside = firstFact(ctx.facts, false);
  const perFile = firstFact(ctx.facts, true);
  const start = (inside: boolean): unknown => {
    const f = inside ? perFile : outside;
    return f === undefined ? undefined : newTest(f, ctx.operators);
  };
  const grown = (add: unknown): unknown => (add === undefined ? undefined : withAdded(tree, path, add));
  const limit = (candidate: unknown): string | undefined => (candidate === undefined ? 'No fact is offered for it.' : limitProblem(candidate));
  const condition = limit(grown(start(false)));
  const groups = [
    { id: 'all', label: 'All of these', add: { all: [start(false)] }, ok: start(false) !== undefined },
    { id: 'any', label: 'Any of these', add: { any: [start(false)] }, ok: start(false) !== undefined },
    { id: 'not', label: 'Not this', add: { not: start(false) }, ok: start(false) !== undefined },
    ...QUANTIFIERS.map((q) => ({ id: q.id, label: q.label, add: { [q.id]: start(true) }, ok: start(true) !== undefined })),
  ].map((g) => {
    const why = g.ok ? limitProblem(withAdded(tree, path, g.add)) : 'No fact is offered for it.';
    return { id: g.id, label: why === undefined ? g.label : `${g.label} (${why})`, disabled: why !== undefined, onSelect: () => ctx.edit((t) => withAdded(t, path, g.add)) };
  });
  return (
    <div className="crit-actions">
      <ReasonButton reason={condition} onClick={() => ctx.edit((t) => withAdded(t, path, start(false)))}>
        Add a condition
      </ReasonButton>
      <Menu label="Add a group" items={groups} trigger={(p) => <Button {...p}>Add a group</Button>} />
    </div>
  );
}

function Branch({ path, node, names, tree, inFile, ctx }: { path: Path; node: unknown; names: ReadonlyMap<string, string>; tree: unknown; inFile: boolean; ctx: ConditionsContext }) {
  const kind = kindOf(node);
  const key = pathKey(path);
  const name = names.get(key) ?? '';
  if (kind === 'test') return <Leaf path={path} node={node as Cond} name={name} tree={tree} inFile={inFile} ctx={ctx} />;
  const here = ctx.issues.get(key);
  if (kind === 'other') {
    return (
      <li className="crit-group">
        <div className="crit-node-head">
          <strong>{name}</strong>
          <NodeMenu name={name} path={path} tree={tree} ctx={ctx} />
        </div>
        <p className="crit-hint">This part of the condition is written in a form the editor does not show: <code>{JSON.stringify(node) ?? 'nothing'}</code>.</p>
        <IssueList issues={here} floorText={ctx.floorText} />
      </li>
    );
  }
  const inside = inFile || kind === 'anyFile' || kind === 'allFiles' || kind === 'noFile';
  const isList = kind === 'all' || kind === 'any';
  return (
    <li className="crit-group" data-kind={kind}>
      <div className="crit-node-head">
        <strong>{name}</strong>
        {isList && !ctx.disabled ? (
          <Field label="Match">
            <select value={kind} aria-label={`${name}: match`} onChange={(e) => ctx.edit((t) => withGroupKind(t, path, e.target.value as GroupKind))}>
              <option value="all">All of these</option>
              <option value="any">Any of these</option>
            </select>
          </Field>
        ) : (
          <span className="crit-group__title">{GROUP_WORDS[kind]}</span>
        )}
        <NodeMenu name={name} path={path} tree={tree} ctx={ctx} />
      </div>
      <IssueList issues={here} floorText={ctx.floorText} />
      <ol className="crit-tree" aria-label={`${name}: ${GROUP_WORDS[kind]?.toLowerCase() ?? ''}`}>
        {childrenOf(node).map((c) => (
          <Branch key={pathKey([...path, ...c.step])} path={[...path, ...c.step]} node={c.node} names={names} tree={tree} inFile={inside} ctx={ctx} />
        ))}
      </ol>
      {isList ? <AddRow path={path} tree={tree} ctx={ctx} /> : null}
    </li>
  );
}

/** The condition of a criterion as a tree of groups and tests the form edits in place. */
export function Conditions({ tree, ctx }: { tree: unknown; ctx: ConditionsContext }) {
  const names = useMemo(() => {
    const out = new Map<string, string>();
    let tests = 0;
    let groups = 0;
    for (const p of allPaths(tree)) out.set(pathKey(p), kindOf(getAt(tree, p)) === 'test' ? `Condition ${++tests}` : `Group ${++groups}`);
    return out;
  }, [tree]);
  const rootKind = kindOf(tree);
  return (
    <>
      <ol className="crit-tree crit-tree--root" aria-label="Conditions">
        <Branch path={[]} node={tree} names={names} tree={tree} inFile={false} ctx={ctx} />
      </ol>
      {rootKind === 'all' || rootKind === 'any' ? null : <AddRow path={[]} tree={tree} ctx={ctx} />}
    </>
  );
}
