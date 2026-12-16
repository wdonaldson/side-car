import { useEffect, useState } from 'react';
import { AppFrame } from '../AppFrame.js';
import { Sheet } from '../Sheet.js';
import { LONG_PRS, MANY_PRS, QUEUE_500_PRS, SAMPLE_PRS, SampleTopBar, type SamplePr } from './sample.js';
import { ComponentsGallery } from './ComponentsGallery.js';
import { QueueScreen } from './QueueScreen.js';

/**
 * A dev harness: the layout primitives composed into one screen with fixture data. The Playwright proof of
 * AC-F00-8.6 drives it at 390, 768 and 1440. `?cards=many|500|long|empty|loading`, `?theme=dark`, `?dir=rtl`.
 */
export function PrimitivesPage() {
  const params = new URLSearchParams(window.location.search);
  const cards = params.get('cards');
  const prs: readonly SamplePr[] = cards === 'many' ? MANY_PRS : cards === '500' ? QUEUE_500_PRS : cards === 'long' ? LONG_PRS : cards === 'empty' ? [] : SAMPLE_PRS;
  const [sheet, setSheet] = useState(false);

  useEffect(() => {
    if (params.get('theme') === 'dark') document.documentElement.dataset['theme'] = 'dark';
    if (params.get('dir') === 'rtl') document.documentElement.dir = 'rtl';
  }, [params]);

  return (
    <AppFrame
      topBar={
        <SampleTopBar
          extra={
            <button type="button" className="ui-btn ui-btn--bar" onClick={() => setSheet(true)}>
              More
            </button>
          }
        />
      }
    >
      {params.get('view') === 'components' ? (
        <ComponentsGallery />
      ) : (
        <QueueScreen prs={prs} loading={cards === 'loading'} onMore={() => setSheet(true)} />
      )}
      <Sheet
        open={sheet}
        onClose={() => setSheet(false)}
        title="More actions"
        footer={
          <>
            <button type="button" className="ui-btn" onClick={() => setSheet(false)}>
              Cancel
            </button>
            <button type="button" className="ui-btn ui-btn--primary" onClick={() => setSheet(false)}>
              Apply
            </button>
          </>
        }
      >
        <div className="sample-actions">
          {['Assign reviewer', 'Snooze for a day', 'Hide from the queue'].map((label) => (
            <button type="button" className="ui-btn sample-sheet-option" key={label}>
              {label}
            </button>
          ))}
        </div>
      </Sheet>
    </AppFrame>
  );
}
