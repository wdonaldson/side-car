import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ApiError, LIVE_KEY_CRITERIA, type ApiClient, type CriteriaItem } from '@prdash/shared';
import { Button, EmptyState, ErrorState, LoadingRows, Tag } from '../../ui/index.js';
import { Editor, type CriteriaEditorApi } from './Editor.js';
import { ReasonButton } from './ReasonButton.js';
import './criteria.css';
import './editor.css';

/** What the panel needs of the API client: the list of criteria, the floors, and what the editor reads and writes. */
export type CriteriaPanelApi = Pick<ApiClient, 'criteria' | 'criteriaFloors'> & CriteriaEditorApi;

/** Tells the listener which keys the service says to read again; returns the way to stop listening (the shell's live channel). */
export type CriteriaLive = (listener: (keys: readonly string[]) => void) => () => void;

type Floor = { id: string; text: string };
type Load = { state: 'loading' } | { state: 'ready'; criteria: CriteriaItem[]; floors: Floor[] } | { state: 'failed'; message: string };

const messageOf = (e: unknown): string => (e instanceof ApiError ? e.message : 'The service did not answer.');

/** Where a criterion comes from, in words: the built-in pack, or the scope that carries it. */
function scopeName(from: CriteriaItem['from']): string {
  if (from === 'default') return 'Built in';
  if (from.level === 'global') return 'Global';
  return `${from.level[0]?.toUpperCase() ?? ''}${from.level.slice(1)} ${from.key}`;
}

/** A calendar day in UTC, `2026-11-06`: the same in every time zone, so the note reads the same for everyone. */
const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10);

/** The criteria grouped by their group, in the order the groups first appear. */
function grouped(criteria: readonly CriteriaItem[]): { group: string; items: CriteriaItem[] }[] {
  const out: { group: string; items: CriteriaItem[] }[] = [];
  for (const c of criteria) {
    const group = c.criterion.group ?? 'Other';
    const found = out.find((g) => g.group === group);
    if (found === undefined) out.push({ group, items: [c] });
    else found.items.push(c);
  }
  return out;
}

const LOCKED_VIEW = 'A platform view cannot be changed: it can be read, to see why a PR is in it.';
export const FLOOR_REASON = 'A floor is part of the product: no criterion or setting can change it.';

function Row({ item, onOpen }: { item: CriteriaItem; onOpen: (id: string) => void }) {
  const { criterion: c } = item;
  const broken = item.issues.length > 0;
  return (
    <li className="criteria-row" aria-label={c.label} data-criterion={c.id}>
      <span className="criteria-row__name">
        <strong>{c.label}</strong>
        <span className="criteria-meta">
          Version {c.version}, {scopeName(item.from)}
        </span>
      </span>
      <span className="criteria-row__tags">
        {item.locked ? <Tag tone="info">Locked, read only</Tag> : null}
        {broken ? <Tag tone="danger">Turned off, does not validate</Tag> : c.enabled ? <Tag tone="success">On</Tag> : <Tag>Off</Tag>}
      </span>
      <span className="criteria-row__tags">
        {item.locked ? (
          <>
            <Button aria-label={`View ${c.label}`} onClick={() => onOpen(c.id)}>
              View
            </Button>
            <ReasonButton reason={LOCKED_VIEW} label={`Edit ${c.label}`} onClick={() => undefined}>
              Edit
            </ReasonButton>
          </>
        ) : (
          <Button aria-label={`Edit ${c.label}`} onClick={() => onOpen(c.id)}>
            Edit
          </Button>
        )}
      </span>
      {broken
        ? item.issues.map((i) => (
            <p className="criteria-note" data-tone="problem" key={`${i.path}:${i.message}`}>
              {i.message}
            </p>
          ))
        : null}
      {item.matchesNothingSince === undefined || broken || !c.enabled ? null : (
        <p className="criteria-note" data-tone="quiet">
          Matches nothing: it last matched on {dayOf(item.matchesNothingSince)}, 30 days or more ago. Check its conditions.
        </p>
      )}
    </li>
  );
}

/**
 * Settings → Views and criteria (F17 T019, AC-F17-1.1): every criterion in force at Global by its group, with its state, version
 * and where it comes from; the platform views are listed locked and read only; the floors no criterion can get past are listed
 * after them; a criterion that has matched nothing for 30 days says so. The list reads again, in place, when the service says the
 * criteria changed, so a change made anywhere shows without a reload.
 */
export function CriteriaPanel({ api, live, crit, onCrit }: { api: CriteriaPanelApi; live?: CriteriaLive; crit?: string | undefined; onCrit?: ((id: string | undefined) => void) | undefined }) {
  const headingId = useId();
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const quiet = useRef(false);
  // The criterion being edited: the address says which (`crit=`), and opening or leaving one tells the shell to change it.
  const [open, setOpen] = useState<string | undefined>(crit);
  useEffect(() => setOpen(crit), [crit]);
  const choose = useCallback(
    (id: string | undefined) => {
      setOpen(id);
      onCrit?.(id);
    },
    [onCrit],
  );

  useEffect(() => {
    let current = true;
    const keep = quiet.current;
    quiet.current = false;
    setLoad((s) => (s.state === 'ready' ? s : { state: 'loading' }));
    Promise.all([api.criteria(), api.criteriaFloors()]).then(
      ([list, floors]) => current && setLoad({ state: 'ready', criteria: list.criteria, floors: floors.floors }),
      (e: unknown) => current && setLoad((s) => (keep && s.state === 'ready' ? s : { state: 'failed', message: messageOf(e) })),
    );
    return () => {
      current = false;
    };
  }, [api, attempt]);

  const refresh = useCallback(() => {
    quiet.current = true;
    setAttempt((n) => n + 1);
  }, []);
  useEffect(() => {
    if (live === undefined) return undefined;
    return live((keys) => {
      if (keys.includes(LIVE_KEY_CRITERIA)) refresh();
    });
  }, [live, refresh]);

  return (
    <section className="criteria-panel" aria-labelledby={headingId}>
      <h2 id={headingId}>Views and criteria</h2>
      {load.state === 'loading' ? (
        <LoadingRows count={4} label="Loading criteria" />
      ) : load.state === 'failed' ? (
        <ErrorState title="Could not load the criteria" hint={`${load.message} Nothing was changed.`}>
          <Button variant="primary" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </Button>
        </ErrorState>
      ) : open !== undefined ? (
        <Editor api={api} id={open} floors={load.floors} {...(live === undefined ? {} : { live })} onClose={() => choose(undefined)} />
      ) : (
        <>
          {load.criteria.length === 0 ? (
            <EmptyState title="No criteria yet" hint="The built-in views and rules appear here once the service has loaded them. Nothing is hidden: with none, the queue has no views." />
          ) : (
            grouped(load.criteria).map(({ group, items }) => (
              <div className="criteria-group" key={group}>
                <h3>{group}</h3>
                <ul className="criteria-list" aria-label={group}>
                  {items.map((i) => (
                    <Row item={i} key={i.criterion.id} onOpen={choose} />
                  ))}
                </ul>
              </div>
            ))
          )}
          <div className="criteria-group">
            <h3>Floors</h3>
            <p className="criteria-meta">Rules no criterion can get past, whatever it says. They are listed so you know what a criterion will be refused for.</p>
            <ul className="criteria-list" aria-label="Floors">
              {load.floors.map((f) => (
                <li className="criteria-row" key={f.id} aria-label={f.id}>
                  <span className="criteria-row__name">{f.text}</span>
                  <span className="criteria-row__tags">
                    <Tag tone="info">Locked, read only</Tag>
                  </span>
                  <span className="criteria-row__tags">
                    <ReasonButton reason={FLOOR_REASON} label={`Edit floor ${f.id}`} onClick={() => undefined}>
                      Edit
                    </ReasonButton>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </section>
  );
}
