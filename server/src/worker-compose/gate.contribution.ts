import { createBackgroundGate, createTimeModel } from '../sections/settings/index.js';
import type { WorkerContribution } from './context.js';

/** The active-hours gate, from the same settings. */
export const gateContribution: WorkerContribution = (ctx) => {
  const { principal, settings } = ctx;
  // The active-hours gate, from the same settings.
  const gate = createBackgroundGate({ time: createTimeModel(settings), principal });
  return { gate };
};
