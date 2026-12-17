import { useRef, type ReactNode } from 'react';
import { Button } from './Button.js';
import { Sheet } from './Sheet.js';

export interface ConfirmDialogProps {
  open: boolean;
  /** The question, as the dialog's accessible name: what is about to happen, to what. */
  title: string;
  /** What the primary button does, named after the action ("Approve pull request"), never "OK" or "Yes". */
  confirmLabel: string;
  cancelLabel?: string;
  /** `danger` for an action that destroys something; the label must then say what. */
  tone?: 'primary' | 'danger';
  /** The request is running: the primary keeps its label, shows a spinner and ignores clicks. */
  busy?: boolean;
  onConfirm: () => void;
  /** Esc, Cancel, Close and a click on the dimmed area all cancel. */
  onCancel: () => void;
  /** What the user is agreeing to, in a sentence or two. */
  children: ReactNode;
}

/**
 * The one confirmation dialog (F18, AC-F18-2.2): a `Sheet` whose initial focus is the action-named primary button,
 * with Cancel beside it. Tab stays inside, Esc and Cancel cancel, "Cancel focused, then Enter" cancels because Enter
 * activates the focused element, and focus returns to the opener. Approval, merge and delete confirmations use it, so
 * every confirmation behaves the same. It never confirms by itself: only a click or Enter on the primary does.
 */
export function ConfirmDialog({ open, title, confirmLabel, cancelLabel = 'Cancel', tone = 'primary', busy = false, onConfirm, onCancel, children }: ConfirmDialogProps) {
  const primary = useRef<HTMLButtonElement>(null);
  return (
    <Sheet
      open={open}
      onClose={onCancel}
      title={title}
      initialFocus={primary}
      footer={
        <>
          <Button onClick={onCancel}>{cancelLabel}</Button>
          <Button ref={primary} variant={tone} loading={busy} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p className="confirm-message">{children}</p>
    </Sheet>
  );
}
