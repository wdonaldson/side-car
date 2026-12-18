import { mentionedReason, ownerReason, raisedReason, requestedReason, yoursReason } from '../sections/focus/index.js';
import type { Registration } from './context.js';

/** The Focus reasons: presentation in code, one line each, in tile order. Which PRs a reason holds is data (view criteria), not here. */
export const focusReasons: Registration = (ctx) => {
  ctx.add(ctx.focusReasons, requestedReason);
  ctx.add(ctx.focusReasons, raisedReason);
  ctx.add(ctx.focusReasons, ownerReason);
  ctx.add(ctx.focusReasons, mentionedReason);
  ctx.add(ctx.focusReasons, yoursReason);
};
