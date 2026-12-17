import { clip, defineReason, excerptOf, nameOf, orUnknown, reviewAction } from './shared.js';

/**
 * The user's auto-review raised the PR. The top finding is shown as text under "AI suggestion, may be wrong"; the label is the
 * screen's, so the block carries only the finding. The AI never decides membership here: the criterion does, and this block only
 * describes the finding (AI is advisory; it may raise a PR, never hide one).
 */
export const raisedReason = defineReason({
  reasonId: 'raised', order: 2, icon: 'sparkles', tag: 'AI raised', why: 'Your auto-review raised this PR. The finding is a suggestion and may be wrong.',
  block: ({ extras, matched }) => {
    const f = extras.finding;
    return {
      reason: 'raised',
      criterionId: matched[0]?.id ?? 'view.focus.raised',
      tag: 'AI raised',
      actions: [reviewAction],
      detail: {
        severity: f?.severity ?? 'low',
        file: clip(f?.file ?? 'unknown', 300),
        ...(f?.line === undefined ? {} : { line: f.line }),
        text: excerptOf(f?.text ?? 'The finding is not available yet.'),
        model: orUnknown(f?.model === undefined ? undefined : nameOf(f.model)),
        ageHours: orUnknown(f?.ageHours),
        more: f?.more ?? 0,
      },
    };
  },
});
