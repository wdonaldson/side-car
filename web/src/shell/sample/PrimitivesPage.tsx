import { useEffect, useState } from 'react';
import { AppFrame } from '../AppFrame.js';
import { ConfirmDialog } from '../ConfirmDialog.js';
import { Sheet } from '../Sheet.js';
import { ToastProvider, useToast } from '../Toast.js';
import { SyncNotice, type SyncNoticeKind } from '../SyncNotice.js';
import { LONG_PRS, MANY_PRS, QUEUE_500_PRS, SAMPLE_PRS, SampleTopBar, type SamplePr } from './sample.js';
import { ComponentsGallery } from './ComponentsGallery.js';
import { QueueScreen } from './QueueScreen.js';

/**
 * A dev harness: the layout primitives composed into one screen with fixture data. The Playwright proof of
 * AC-F00-8.6 drives it at 390, 768 and 1440. `?cards=many|500|long|empty|loading`, `?sync=syncing|failed|rate-limited|expired|offline|partial`, `?theme=dark`, `?dir=rtl`.
 */
export function PrimitivesPage() {
  return (
    <ToastProvider>
      <PrimitivesBody />
    </ToastProvider>
  );
}

function PrimitivesBody() {
  const toast = useToast();
  const params = new URLSearchParams(window.location.search);
  const cards = params.get('cards');
  const prs: readonly SamplePr[] = cards === 'many' ? MANY_PRS : cards === '500' ? QUEUE_500_PRS : cards === 'long' ? LONG_PRS : cards === 'empty' ? [] : SAMPLE_PRS;
  const [sheet, setSheet] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [result, setResult] = useState('');
  const sync = params.get('sync') as SyncNoticeKind | null;

  useEffect(() => {
    if (params.get('theme') === 'dark') document.documentElement.dataset['theme'] = 'dark';
    if (params.get('dir') === 'rtl') document.documentElement.dir = 'rtl';
  }, [params]);

  return (
    <AppFrame
      topBar={
        <SampleTopBar
          extra={
            <>
              <button type="button" className="ui-btn ui-btn--bar" onClick={() => setSheet(true)}>
                More
              </button>
              <button type="button" className="ui-btn ui-btn--bar" onClick={() => setConfirm(true)}>
                Approve
              </button>
              <button
                type="button"
                className="ui-btn ui-btn--bar"
                onClick={() => {
                  setResult('Archived.');
                  toast.show({ message: 'Archived billing-api#412', onUndo: () => setResult('Archive undone.') });
                }}
              >
                Archive
              </button>
            </>
          }
        />
      }
    >
      {params.get('view') === 'components' ? (
        <ComponentsGallery />
      ) : (
        <>
          {sync === null ? null : (
            <SyncNotice
              kind={sync}
              source="GitHub (contoso)"
              cachedAgo="14 minutes ago"
              missing="3 repositories of Azure DevOps (acme)"
              retryIn="in 8 minutes"
              onRetry={() => setResult('Retrying.')}
              onReconnect={() => setResult('Reconnecting.')}
            />
          )}
          <QueueScreen prs={prs} loading={cards === 'loading'} onMore={() => setSheet(true)} />
        </>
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
      <ConfirmDialog
        open={confirm}
        title="Approve billing-api#412?"
        confirmLabel="Approve pull request"
        onConfirm={() => {
          setResult('Approved billing-api#412.');
          setConfirm(false);
        }}
        onCancel={() => {
          setResult('Cancelled.');
          setConfirm(false);
        }}
      >
        You have viewed all 6 files. Your approval is posted to the platform under your account.
      </ConfirmDialog>
      <p className="sample-result" data-testid="confirm-result">
        {result}
      </p>
    </AppFrame>
  );
}
