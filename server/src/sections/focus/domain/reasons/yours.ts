import type { FocusAction } from '@prdash/shared';
import { boolFact, defineReason, excerptOf, nameOf, reviewAction } from './shared.js';

const LATER = 'arrives with actions';

/**
 * The user's own PR needs something from them. Each matched criterion is a pill; up to two waiting comments are excerpts. Merge (or
 * Complete) is offered only where the platform says the PR can merge, Auto-merge (or Auto-complete) where it says it cannot, and
 * neither where the app does not know: it never guesses either way (AC-F03-4.2, FR-021). The posting actions are disabled with
 * their reason until `actions` ships them.
 */
export const yoursReason = defineReason({
  reasonId: 'yours', order: 5, icon: 'user', tag: 'Your PR', why: 'Your own PR needs something from you.',
  block: ({ record, snapshot, extras, matched }) => {
    const ado = record.source === 'ado';
    const canMerge = boolFact(snapshot, 'readiness.mergeable');
    const autoMergeOn = boolFact(snapshot, 'readiness.autoMergeOn');
    const actions: FocusAction[] = [{ kind: 'open', label: 'Open' }, reviewAction];
    if (canMerge === true) actions.push({ kind: 'merge', label: ado ? 'Complete' : 'Merge', disabled: LATER });
    else if (canMerge === false) actions.push({ kind: 'auto-merge', label: ado ? 'Auto-complete' : 'Auto-merge', disabled: LATER });
    if (record.checks === 'fail') actions.push({ kind: 'rerun-checks', label: 'Re-run checks', disabled: LATER });
    return {
      reason: 'yours',
      criterionId: matched[0]?.id ?? 'view.focus.yours',
      tag: 'Your PR',
      actions,
      detail: {
        needs: matched.slice(0, 10).map((m) => ({ criterionId: m.id, label: nameOf(m.label) })),
        waiting: (extras.waiting ?? []).slice(0, 2).map((w) => ({ author: nameOf(w.author), excerpt: excerptOf(w.excerpt) })),
        canMerge,
        autoMergeOn,
        platformWord: ado ? 'Complete' : 'Merge',
      },
    };
  },
});
