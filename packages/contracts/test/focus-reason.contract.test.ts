// The Focus reason contract kit, run against the smallest correct implementation (fakes/extension-points.ts). @AC-F00-2.1

import { focusReasonContract } from '../src/ranking-and-focus.kit.js';
import { snapshotOf } from '../src/kit-support.js';
import { requestedReason } from './fakes/extension-points.js';

focusReasonContract('review requested', () => ({
  reason: requestedReason,
  snapshots: [snapshotOf({ 'review.requestedOfMe': false }), snapshotOf({ 'review.requestedOfMe': true })],
}));
