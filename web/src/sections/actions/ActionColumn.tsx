import { useId, useState } from 'react';
import type { QueueAuthor } from '@prdash/shared';
import { Button, Tooltip } from '../../ui/index.js';
import { actionsFor, type ActionSpec } from './action-model.js';
import './actions.css';

export interface ActionColumnProps {
  /** Who wrote the PR: whether it has an accountable human decides "Reassign" or "Assign owner". */
  author: QueueAuthor;
}

/**
 * One action, disabled with its reason (FR-012): visible, never operable. It carries no handler that sends, queues or logs anything; a click
 * or a tap only shows the reason (the tooltip, which is the popover on touch). The reason is also its accessible description. M2 enables
 * a control by giving it a handler here; nothing moves.
 */
function DisabledAction({ action }: { action: ActionSpec }) {
  const reasonId = useId();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Tooltip content={action.reason} open={open} onOpenChange={setOpen} placement="bottom">
        <Button aria-disabled="true" aria-describedby={reasonId} onClick={() => setOpen(true)}>
          {action.label}
        </Button>
      </Tooltip>
      <span id={reasonId} className="ui-visually-hidden">
        {action.reason}
      </span>
    </>
  );
}

/**
 * The action column's buttons (F05 T010, AC-F05-2.1 and 2.2 are M2): Review, Approve, Request changes, Merge when ready, Snooze, and Reassign or
 * Assign owner. In v0.1 all are disabled with the one reason, and nothing here can write (FR-013, FR-014).
 */
export function ActionColumn({ author }: ActionColumnProps) {
  const actions = actionsFor(author);
  return (
    <div className="actions" role="group" aria-label="Actions">
      {actions.map((a) => (
        <span key={a.id} className="actions__item" data-action={a.id}>
          <DisabledAction action={a} />
        </span>
      ))}
    </div>
  );
}
