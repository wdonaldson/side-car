import { clip, defineReason, nameOf, orUnknown, reviewAction } from './shared.js';

/** The PR changes paths the user owns: the rule, the pattern, "via" a team or group, and how many files (AC-F03-2.3). */
export const ownerReason = defineReason({
  reasonId: 'owner', order: 3, icon: 'shield', tag: 'Code owner', why: 'The PR changes files you own.',
  block: ({ extras, matched }) => {
    const o = extras.owner;
    return {
      reason: 'owner',
      criterionId: matched[0]?.id ?? 'view.focus.owner',
      tag: 'Code owner',
      actions: [reviewAction],
      detail: {
        rule: nameOf(o?.rule ?? 'unknown'),
        pattern: clip(o?.pattern ?? 'unknown', 300),
        via: o?.via ?? 'codeowners',
        ownedFiles: orUnknown(o?.ownedFiles),
      },
    };
  },
});
