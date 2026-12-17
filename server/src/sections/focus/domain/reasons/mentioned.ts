import { clip, defineReason, excerptOf, nameOf, orUnknown, reviewAction } from './shared.js';

/** Someone mentioned the user, or a team they are in, and nobody answered: the comment as text, the author, the age and the place. */
export const mentionedReason = defineReason({
  reasonId: 'mentioned', order: 4, icon: 'at-sign', tag: 'Mention', why: 'You were mentioned and have not answered.',
  block: ({ extras, matched }) => {
    const m = extras.mention;
    return {
      reason: 'mentioned',
      criterionId: matched[0]?.id ?? 'view.focus.mentioned',
      tag: 'Mention',
      // Reply needs the composer and `actions`' reply kind, which arrive later: it is shown, disabled, with the reason (question 7).
      actions: [reviewAction, { kind: 'reply', label: 'Reply', disabled: 'arrives with replying' }],
      detail: {
        excerpt: excerptOf(m?.excerpt ?? ''),
        author: orUnknown(m?.author === undefined ? undefined : nameOf(m.author)),
        ageHours: orUnknown(m?.ageHours),
        location: orUnknown(m?.location === undefined ? undefined : clip(m.location, 300)),
        threadId: clip(m?.threadId ?? 'unknown', 200),
      },
    };
  },
});
