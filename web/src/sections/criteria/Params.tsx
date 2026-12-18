import { useId, useState } from 'react';
import type { CriteriaIssue } from '@prdash/shared';
import { Button } from '../../ui/index.js';
import { IssueList } from './Conditions.js';
import { ReasonButton } from './ReasonButton.js';
import { Field, LinesField, NumberField } from './ValueInput.js';
import { PARAM_TYPES, PARAM_TYPE_WORDS, paramNameProblem, startDefault, type ParamDef, type Path } from './editor-model.js';

/** Where a parameter is used, in words: "Condition 2 and Condition 4". */
const usedBy = (uses: readonly Path[], nameOf: (p: Path) => string): string => uses.map((p) => nameOf(p)).join(' and ');

/**
 * The criterion's parameters: named values a condition can read in place of a fixed one (the paths a repo may change, a number of
 * days). Each has a type, a default and optional limits; one that a condition uses cannot be removed or change type until it is let go.
 */
export function Params({
  params,
  uses,
  nameOf,
  disabled,
  valuesOnly = false,
  issues,
  floorText,
  onChange,
}: {
  params: Readonly<Record<string, ParamDef>>;
  uses: ReadonlyMap<string, readonly Path[]>;
  nameOf: (path: Path) => string;
  disabled: boolean;
  /** At a scope below Global: the values can change, the parameters themselves (names, types, limits) cannot. */
  valuesOnly?: boolean;
  issues: ReadonlyMap<string, readonly CriteriaIssue[]>;
  floorText: (id: string) => string | undefined;
  onChange: (next: Record<string, ParamDef>) => void;
}) {
  const names = Object.keys(params);
  const [name, setName] = useState('');
  const [type, setType] = useState<string>('integer');
  const nameId = useId();
  const [tried, setTried] = useState(false);
  const problem = name === '' ? (tried ? 'Give the parameter a name.' : undefined) : paramNameProblem(name, names);
  const set = (n: string, patch: Partial<ParamDef>): void => onChange({ ...params, [n]: { ...(params[n] as ParamDef), ...patch } });
  const clean = (n: string, key: 'min' | 'max'): void => {
    const { [key]: _gone, ...rest } = params[n] as ParamDef;
    void _gone;
    onChange({ ...params, [n]: rest as ParamDef });
  };
  return (
    <section className="crit-params" aria-label="Parameters">
      <h4 className="crit-editor__sub">Parameters</h4>
      <p className="crit-hint">A parameter is a named value a condition can read, so a rule can be tuned (a number of days, a list of paths) without rewriting it. A repo may override a parameter&apos;s value.</p>
      {valuesOnly ? <p className="crit-hint">At a scope you can change a parameter&apos;s value. Its name, type and limits are Global&apos;s.</p> : null}
      {names.length === 0 ? <p className="crit-hint">This criterion has no parameters.</p> : null}
      <ul className="crit-tree">
        {names.map((n) => {
          const d = params[n] as ParamDef;
          const used = uses.get(n) ?? [];
          const lockWhy = used.length > 0 ? `Used by ${usedBy(used, nameOf)}.` : undefined;
          const numeric = d.type === 'integer' || d.type === 'number';
          const here = issues.get(`params.${n}`);
          return (
            <li key={n} className="crit-leaf">
              <div role="group" aria-label={`Parameter ${n}`} className="crit-leaf__body">
                <div className="crit-node-head">
                  <strong>
                    <code>{n}</code>, {PARAM_TYPE_WORDS[d.type] ?? d.type}
                  </strong>
                  {disabled || valuesOnly ? null : (
                    <ReasonButton
                      reason={lockWhy === undefined ? undefined : `${lockWhy} Take it out of the condition first.`}
                      label={`Remove parameter ${n}`}
                      onClick={() => {
                        const { [n]: _out, ...rest } = params;
                        void _out;
                        onChange(rest);
                      }}
                    >
                      Remove
                    </ReasonButton>
                  )}
                </div>
                {d.type === 'boolean' ? (
                  <label className="crit-check">
                    <input type="checkbox" checked={d.default === true} disabled={disabled} onChange={(e) => set(n, { default: e.target.checked })} />
                    <span>Default: {d.default === true ? 'yes' : 'no'}</span>
                  </label>
                ) : d.type === 'string[]' ? (
                  <LinesField label="Default" value={d.default} disabled={disabled} numbers={false} onChange={(v) => set(n, { default: v })} />
                ) : d.type === 'string' ? (
                  <Field label="Default">
                    <input type="text" autoComplete="off" spellCheck={false} value={typeof d.default === 'string' ? d.default : ''} disabled={disabled} onChange={(e) => set(n, { default: e.target.value })} />
                  </Field>
                ) : (
                  <NumberField label="Default" value={d.default} disabled={disabled} onChange={(v) => set(n, { default: v })} />
                )}
                {numeric ? (
                  <>
                    <NumberField label="Lowest allowed (optional)" value={d.min ?? ''} disabled={disabled || valuesOnly} onChange={(v) => (typeof v === 'number' ? set(n, { min: v }) : clean(n, 'min'))} />
                    <NumberField label="Highest allowed (optional)" value={d.max ?? ''} disabled={disabled || valuesOnly} onChange={(v) => (typeof v === 'number' ? set(n, { max: v }) : clean(n, 'max'))} />
                  </>
                ) : null}
                {lockWhy !== undefined && !disabled ? <p className="crit-hint">{lockWhy}</p> : null}
                <IssueList issues={here} floorText={floorText} />
              </div>
            </li>
          );
        })}
      </ul>
      {disabled || valuesOnly ? null : (
        <form
          className="crit-addparam"
          onSubmit={(e) => {
            e.preventDefault();
            if (name === '' || paramNameProblem(name, names) !== undefined) {
              setTried(true);
              return;
            }
            onChange({ ...params, [name]: { type, default: startDefault(type) } });
            setName('');
            setTried(false);
          }}
        >
          <Field label="New parameter name" hint={problem === undefined ? undefined : <span className="crit-hint" data-tone="problem" id={nameId}>{problem}</span>}>
            <input type="text" autoComplete="off" spellCheck={false} value={name} aria-invalid={problem !== undefined || undefined} aria-describedby={problem === undefined ? undefined : nameId} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Type">
            <select value={type} onChange={(e) => setType(e.target.value)}>
              {PARAM_TYPES.map((t) => (
                <option key={t} value={t}>
                  {PARAM_TYPE_WORDS[t]}
                </option>
              ))}
            </select>
          </Field>
          <Button type="submit">Add parameter</Button>
        </form>
      )}
    </section>
  );
}
