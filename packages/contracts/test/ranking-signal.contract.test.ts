// The ranking signal contract kit, run against the smallest correct implementation (fakes/extension-points.ts). @AC-F00-2.1

import { rankingSignalContract } from '../src/ranking-and-focus.kit.js';
import { snapshotOf } from '../src/kit-support.js';
import { aiRaiseSignal, waitingSignal } from './fakes/extension-points.js';

const quiet = snapshotOf({ 'wait.hours': 2 });
const waiting = snapshotOf({ 'wait.hours': 50, 'ai.highestSeverity': 'high' });

rankingSignalContract('waiting (code)', () => ({ signal: waitingSignal, snapshots: [quiet, waiting] }));
rankingSignalContract('AI raise-only', () => ({ signal: aiRaiseSignal, snapshots: [quiet, waiting] }));
