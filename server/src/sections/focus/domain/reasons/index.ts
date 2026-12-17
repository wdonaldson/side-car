import { mentionedReason } from './mentioned.js';
import { ownerReason } from './owner.js';
import { raisedReason } from './raised.js';
import { requestedReason } from './requested.js';
import type { FocusReasonModule } from './shared.js';
import { yoursReason } from './yours.js';

export { mentionedReason, ownerReason, raisedReason, requestedReason, yoursReason };
export { clip, defineReason, excerptOf, nameOf, orUnknown, reviewAction } from './shared.js';
export type { FocusReasonModule, ReasonContext, ReasonExtras } from './shared.js';

/** The five reasons in tile order. A sixth is a new module, a new tile and a new key (constitution VII), not a setting. */
export const FOCUS_REASONS: readonly FocusReasonModule[] = [requestedReason, raisedReason, ownerReason, mentionedReason, yoursReason];
