import { defineReason, nameOf, orUnknown, reviewAction } from './shared.js';

/** A review was requested of the user, directly or through a team or group (plan D4): who, when, and "via". */
export const requestedReason = defineReason({
  reasonId: 'requested', order: 1, icon: 'inbox', tag: 'Requested', why: 'A review was requested of you.',
  block: ({ extras, matched }) => ({
    reason: 'requested',
    criterionId: matched[0]?.id ?? 'view.focus.requested',
    tag: 'Requested',
    actions: [reviewAction],
    detail: {
      by: orUnknown(extras.requested?.by === undefined ? undefined : nameOf(extras.requested.by)),
      at: orUnknown(extras.requested?.at),
      ...(extras.requested?.via === undefined ? {} : { via: nameOf(extras.requested.via) }),
    },
  }),
});
