/**
 * A mock queue, and only that: the fixture the layout primitives are proven on (SplitView, CardList, Sheet; AC-F00-8.6),
 * served by the dev harness at /__dev/primitives/ and the primitives' stories. It is not the Full queue. F02's screen is
 * built in `web/src/sections/ranking` on the typed queue API and replaces nothing here. Nothing in `sample/` reaches a
 * release build: `web/test/build-output.test.ts` fails if the fixture's strings or styles appear in one (F18 T033).
 */
import { useState } from 'react';
import { CardList } from '../../ui/index.js';
import { EmptyState } from '../../ui/index.js';
import { useLayoutMode } from '../../ui/index.js';
import { SplitView, type PaneName } from '../../ui/index.js';
import type { WidthStore } from '../../ui/index.js';
import { PrCard, SAMPLE_PRS, type SamplePr } from './sample.js';
import './sample.css';

export interface QueueScreenProps {
  prs?: readonly SamplePr[];
  loading?: boolean;
  layoutId?: string;
  storage?: WidthStore | null;
  /** Which panes exist (stories show the two-pane forms). */
  panes?: 'three' | 'left-middle' | 'middle-right';
  initialPane?: PaneName;
  initialDrawerOpen?: boolean;
  initialSelectedKey?: string | null;
  /** Called when the user asks for the sheet (the dev page owns one). */
  onMore?: () => void;
}

const VIEWS = ['Needs me', 'Mine', 'Team', 'Stale'];

/** A queue screen made of the primitives, with sample content. Used by the stories and the dev page. */
export function QueueScreen(props: QueueScreenProps) {
  const { prs = SAMPLE_PRS, loading = false, layoutId = 'queue', panes = 'three', onMore } = props;
  const mode = useLayoutMode();
  const [pane, setPane] = useState<PaneName>(props.initialPane ?? 'middle');
  const [drawer, setDrawer] = useState(props.initialDrawerOpen ?? false);
  const [view, setView] = useState(VIEWS[0] as string);
  const [selected, setSelected] = useState<string | null>(props.initialSelectedKey ?? null);
  const current = prs.find((p) => p.id === selected);

  const hasLeft = panes !== 'middle-right';
  const hasRight = panes !== 'left-middle';

  const leftPane = hasLeft ? (
    <nav className="sample-nav" aria-label="Views">
      {mode === 'narrow' ? (
        <button type="button" className="ui-btn" onClick={() => setPane('middle')}>
          Back to the queue
        </button>
      ) : null}
      {VIEWS.map((v) => (
        <button
          type="button"
          className="ui-btn"
          key={v}
          aria-current={v === view}
          onClick={() => {
            setView(v);
            setPane('middle');
          }}
        >
          {v}
        </button>
      ))}
    </nav>
  ) : undefined;

  const rightPane = hasRight ? (
    <div className="sample-stack">
      {mode === 'narrow' ? (
        <button type="button" className="ui-btn" onClick={() => setPane('middle')}>
          Back to the queue
        </button>
      ) : null}
      <h2>{current === undefined ? 'Actions' : current.title}</h2>
      {current === undefined ? (
        <p className="sample-muted">Select a pull request.</p>
      ) : (
        <div className="sample-actions">
          <button type="button" className="ui-btn ui-btn--primary" onClick={onMore}>
            Review
          </button>
          <button type="button" className="ui-btn" onClick={onMore}>
            Assign reviewer
          </button>
          <button type="button" className="ui-btn">
            Snooze
          </button>
        </div>
      )}
    </div>
  ) : undefined;

  const middlePane = (
    <>
      {(mode === 'narrow' && hasLeft) || (mode === 'medium' && hasRight) ? (
        <div className="sample-stack">
          <div className="sample-actions">
            {mode === 'narrow' ? (
              <button type="button" className="ui-btn" onClick={() => setPane('left')}>
                Views: {view}
              </button>
            ) : (
              <button type="button" className="ui-btn" aria-expanded={drawer} onClick={() => setDrawer(true)}>
                Actions
              </button>
            )}
          </div>
        </div>
      ) : null}
      <CardList
        label="Pull requests"
        items={prs}
        loading={loading}
        getKey={(p) => p.id}
        selectedKey={selected}
        onSelect={(key) => setSelected(key)}
        onActivate={(key) => {
          setSelected(key);
          if (mode === 'narrow' && hasRight) setPane('right');
          if (mode === 'medium' && hasRight) setDrawer(true);
        }}
        renderCard={(pr) => <PrCard pr={pr} />}
        empty={
          <EmptyState title={`No pull requests in ${view}`} hint="Try another view, or sync now.">
            <button type="button" className="ui-btn" onClick={() => setView(VIEWS[1] as string)}>
              Show Mine
            </button>
          </EmptyState>
        }
        globalKeys
      />
    </>
  );

  return (
    <SplitView
      layoutId={layoutId}
      {...(leftPane === undefined ? {} : { left: leftPane, leftLabel: 'Views' })}
      middle={middlePane}
      middleLabel="Pull requests"
      {...(rightPane === undefined ? {} : { right: rightPane, rightLabel: 'Actions' })}
      activePane={pane}
      drawerOpen={drawer}
      onDrawerOpenChange={setDrawer}
      {...(props.storage === undefined ? {} : { storage: props.storage })}
    />
  );
}
