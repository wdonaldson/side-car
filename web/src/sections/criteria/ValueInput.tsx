import { useEffect, useId, useState, type ReactNode } from 'react';
import {
  BLANK,
  COUNT_COMPARATORS,
  COUNT_WORDS,
  DURATION_UNITS,
  UNIT_WORDS,
  isBlank,
  shapeOf,
  type Fact,
  type ValueShape,
} from './editor-model.js';

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A labelled control; a hint under it is outside the label, so the control's name is the label alone and the hint describes it. */
export function Field({ label, children, wide, hint }: { label: string; children: ReactNode; wide?: boolean; hint?: ReactNode }) {
  return (
    <div className="crit-field" data-wide={wide || undefined}>
      <label>
        <span>{label}</span>
        {children}
      </label>
      {hint}
    </div>
  );
}

/** A number typed as text: what is not a number is a blank (never 0), so the form cannot save a value the person did not give. */
export function NumberField({ label, value, onChange, disabled, unit }: { label: string; value: unknown; onChange: (v: unknown) => void; disabled: boolean; unit?: string | undefined }) {
  const [text, setText] = useState(typeof value === 'number' ? String(value) : '');
  useEffect(() => {
    // An outside change (another condition's retarget) shows; what the person is typing is left alone while it parses to the same number.
    setText((t) => (typeof value === 'number' ? (Number(t) === value && t.trim() !== '' ? t : String(value)) : isBlank(value) && t.trim() !== '' && Number.isFinite(Number(t)) ? '' : t));
  }, [value]);
  const bad = text.trim() !== '' && !Number.isFinite(Number(text));
  return (
    <Field label={unit === undefined ? label : `${label} (${unit})`} hint={bad ? <span className="crit-hint" data-tone="problem">Enter a number.</span> : undefined}>
      <input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={text}
        disabled={disabled}
        aria-invalid={bad || undefined}
        onChange={(e) => {
          setText(e.target.value);
          const t = e.target.value.trim();
          onChange(t !== '' && Number.isFinite(Number(t)) ? Number(t) : BLANK);
        }}
      />
    </Field>
  );
}

/** A list typed one entry per line; empty lines are dropped. */
export function LinesField({ label, value, onChange, disabled, numbers }: { label: string; value: unknown; onChange: (v: unknown) => void; disabled: boolean; numbers: boolean }) {
  const items = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  const [text, setText] = useState(items.map((x) => (isBlank(x) ? '' : String(x))).join('\n'));
  useEffect(() => {
    const now = items.map((x) => (isBlank(x) ? '' : String(x)));
    setText((t) => (JSON.stringify(t.split('\n').map((l) => l.trim()).filter((l) => l !== '')) === JSON.stringify(now.filter((l) => l !== '')) ? t : now.join('\n')));
  }, [value]);
  const hint = numbers ? 'One number per line.' : 'One per line.';
  const id = useId();
  return (
    <Field label={label} wide hint={<span className="crit-hint" id={id}>{hint}</span>}>
      <textarea
        rows={Math.min(6, Math.max(2, text.split('\n').length))}
        value={text}
        disabled={disabled}
        spellCheck={false}
        aria-describedby={id}
        onChange={(e) => {
          setText(e.target.value);
          const lines = e.target.value.split('\n').map((l) => l.trim()).filter((l) => l !== '');
          onChange(numbers ? lines.map((l) => (Number.isFinite(Number(l)) ? Number(l) : BLANK)) : lines);
        }}
      />
    </Field>
  );
}

export function UnitSelect({ value, onChange, disabled }: { value: string; onChange: (u: string) => void; disabled: boolean }) {
  return (
    <Field label="Unit">
      <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {DURATION_UNITS.map((u) => (
          <option key={u} value={u}>
            {UNIT_WORDS[u]}
          </option>
        ))}
        {DURATION_UNITS.includes(value as (typeof DURATION_UNITS)[number]) ? null : <option value={value}>{value}</option>}
      </select>
    </Field>
  );
}

const unitOf = (d: unknown): string => (isRec(d) && typeof d['unit'] === 'string' ? d['unit'] : 'days');
const amountOf = (d: unknown): unknown => (isRec(d) && typeof d['duration'] === 'number' ? d['duration'] : isBlank(d) ? BLANK : isRec(d) ? BLANK : d);

/** The input for a condition's value, by the shape the fact and operator take. */
export function ValueInput({ fact, op, shape, value, onChange, disabled }: { fact: Fact | undefined; op: string; shape?: ValueShape | undefined; value: unknown; onChange: (v: unknown) => void; disabled: boolean }) {
  const s = shape ?? shapeOf(fact, op);
  switch (s) {
    case 'bool':
      return (
        <Field label="Value">
          <select value={value === false ? 'no' : 'yes'} disabled={disabled} onChange={(e) => onChange(e.target.value === 'yes')}>
            <option value="yes">Yes</option>
            <option value="no">No</option>
          </select>
        </Field>
      );
    case 'emptiness':
      return (
        <Field label="Value">
          <select value={value === false ? 'no' : 'yes'} disabled={disabled} onChange={(e) => onChange(e.target.value === 'yes')}>
            <option value="yes">Is empty</option>
            <option value="no">Is not empty</option>
          </select>
        </Field>
      );
    case 'choice': {
      const options = fact?.enumValues ?? [];
      const current = typeof value === 'string' ? value : '';
      return (
        <Field label="Value">
          <select value={current} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
            {current === '' ? <option value="">Choose a value</option> : null}
            {options.includes(current) || current === '' ? null : <option value={current}>{current} (not offered)</option>}
            {options.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        </Field>
      );
    }
    case 'choices': {
      const options = fact?.enumValues ?? [];
      const chosen = Array.isArray(value) ? (value as unknown[]).map(String) : [];
      const all = [...options, ...chosen.filter((c) => !options.includes(c))];
      return (
        <fieldset className="crit-choices" disabled={disabled}>
          <legend>Any of</legend>
          {all.map((o) => (
            <label key={o} className="crit-check">
              <input
                type="checkbox"
                checked={chosen.includes(o)}
                onChange={(e) => onChange(all.filter((x) => (x === o ? e.target.checked : chosen.includes(x))))}
              />
              <span>{options.includes(o) ? o : `${o} (not offered)`}</span>
            </label>
          ))}
        </fieldset>
      );
    }
    case 'number':
      return <NumberField label="Number" value={value} onChange={onChange} disabled={disabled} unit={fact?.unit} />;
    case 'numbers':
      return <LinesField label="Numbers" value={value} onChange={onChange} disabled={disabled} numbers />;
    case 'duration':
      if (typeof value === 'number') return <NumberField label="Milliseconds" value={value} onChange={onChange} disabled={disabled} />;
      return (
        <>
          <NumberField label="Amount" value={amountOf(value)} onChange={(n) => onChange(typeof n === 'number' ? { duration: n, unit: unitOf(value) } : BLANK)} disabled={disabled} />
          <UnitSelect value={unitOf(value)} disabled={disabled} onChange={(u) => onChange({ duration: typeof amountOf(value) === 'number' ? amountOf(value) : 0, unit: u })} />
        </>
      );
    case 'range': {
      const [lo, hi] = Array.isArray(value) ? (value as unknown[]) : [BLANK, BLANK];
      return (
        <>
          <NumberField label="From" value={lo} onChange={(n) => onChange([n, hi ?? BLANK])} disabled={disabled} unit={fact?.unit} />
          <NumberField label="To" value={hi} onChange={(n) => onChange([lo ?? BLANK, n])} disabled={disabled} unit={fact?.unit} />
        </>
      );
    }
    case 'durationRange': {
      const [lo, hi] = Array.isArray(value) ? (value as unknown[]) : [BLANK, BLANK];
      const unit = unitOf(lo);
      const wrap = (n: unknown): unknown => (typeof n === 'number' ? { duration: n, unit } : BLANK);
      return (
        <>
          <NumberField label="From" value={amountOf(lo)} onChange={(n) => onChange([wrap(n), hi])} disabled={disabled} />
          <NumberField label="To" value={amountOf(hi)} onChange={(n) => onChange([lo, wrap(n)])} disabled={disabled} />
          <UnitSelect
            value={unit}
            disabled={disabled}
            onChange={(u) => onChange([lo, hi].map((d) => ({ duration: typeof amountOf(d) === 'number' ? amountOf(d) : 0, unit: u })))}
          />
        </>
      );
    }
    case 'count': {
      const key = isRec(value) ? (Object.keys(value)[0] ?? 'gte') : 'gte';
      const n = isRec(value) ? value[key] : BLANK;
      return (
        <>
          <Field label="Entries">
            <select value={key} disabled={disabled} onChange={(e) => onChange({ [e.target.value]: typeof n === 'number' ? n : 0 })}>
              {COUNT_COMPARATORS.map((k) => (
                <option key={k} value={k}>
                  {COUNT_WORDS[k]}
                </option>
              ))}
            </select>
          </Field>
          <NumberField label="Number" value={n} onChange={(v) => onChange(typeof v === 'number' ? { [key]: v } : { [key]: BLANK })} disabled={disabled} />
        </>
      );
    }
    case 'text':
      return (
        <Field label="Value">
          <input type="text" autoComplete="off" spellCheck={false} value={typeof value === 'string' ? value : ''} disabled={disabled} onChange={(e) => onChange(e.target.value === '' ? BLANK : e.target.value)} />
        </Field>
      );
    case 'texts':
      return <LinesField label={op === 'glob' ? 'Patterns' : 'Values'} value={value} onChange={onChange} disabled={disabled} numbers={false} />;
    default:
      return null;
  }
}
