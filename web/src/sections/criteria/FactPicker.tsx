import { useId } from 'react';
import { Tag } from '../../ui/index.js';
import { groupFacts, groupWord, type Fact } from './editor-model.js';

const TYPE_WORDS: Readonly<Record<string, string>> = {
  bool: 'yes or no',
  int: 'whole number',
  duration: 'length of time',
  ratio: 'ratio',
  enum: 'one of a set',
  string: 'text',
  'string[]': 'list of text',
  ref: 'reference',
  'ref[]': 'list of references',
  'file-list': 'list of files',
};
export const typeWord = (t: string): string => TYPE_WORDS[t] ?? t;

const PLATFORM_WORDS: Readonly<Record<string, string>> = { github: 'GitHub', ado: 'Azure DevOps' };

/** What the picker says about the chosen fact: its type, who fills it, and whether it can be read yet. */
export function FactNote({ fact, id }: { fact: Fact | undefined; id: string }) {
  if (fact === undefined) {
    return (
      <p className="crit-hint" id={id} data-tone="problem">
        This fact is not in the catalogue, so the condition cannot be evaluated. Choose another fact.
      </p>
    );
  }
  const only = fact.platforms.length === 1 ? PLATFORM_WORDS[fact.platforms[0] ?? ''] : undefined;
  return (
    <div className="crit-fact-note" id={id}>
      <p className="crit-hint">
        {typeWord(fact.type)}
        {fact.unit === undefined ? '' : `, in ${fact.unit}`}. Filled by {fact.section}. {fact.description}
        {fact.available ? '' : ' Nothing fills it yet, so the condition is unknown and matches nothing.'}
        {fact.origin === 'ai' ? ' AI can raise attention only: fast-path, bulk, risk and agent rules refuse it.' : ''}
      </p>
      <p className="crit-tags">
        {fact.available ? null : <Tag tone="warning">Not available yet</Tag>}
        {fact.deprecated === undefined ? null : <Tag tone="warning">{`Deprecated since catalogue ${fact.deprecated}`}</Tag>}
        {fact.origin === 'ai' ? <Tag tone="ai">AI, advisory</Tag> : null}
        {only === undefined ? null : <Tag>{`${only} only`}</Tag>}
        {fact.viewerRelative ? <Tag>Depends on who is looking</Tag> : null}
      </p>
    </div>
  );
}

/**
 * The fact a condition reads, from the catalogue: a native list grouped by topic, each fact with its label and type, a mark when no
 * source fills it yet or it is deprecated, and a note below the list about the chosen one. A fact the catalogue does not hold (a stored
 * criterion that names one) stays in the list, flagged, so the condition is not changed behind the person's back.
 */
export function FactPicker({ facts, value, onChange, disabled, inFile }: { facts: readonly Fact[]; value: string; onChange: (id: string) => void; disabled: boolean; inFile: boolean }) {
  const noteId = useId();
  const chosen = facts.find((f) => f.id === value);
  const offered = facts.filter((f) => (f.perFile === true) === inFile || f.id === value);
  return (
    <div className="crit-field crit-field--fact">
      <label>
        <span>Fact</span>
        <select value={value} disabled={disabled} aria-describedby={noteId} onChange={(e) => onChange(e.target.value)}>
          {chosen === undefined ? <option value={value}>{value} (not in the catalogue)</option> : null}
          {groupFacts(offered).map((g) => (
            <optgroup key={g.group} label={groupWord(g.group)}>
              {g.facts.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label} ({typeWord(f.type)}){f.available ? '' : ', not available yet'}
                  {f.deprecated === undefined ? '' : ', deprecated'}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      <FactNote fact={chosen} id={noteId} />
    </div>
  );
}
