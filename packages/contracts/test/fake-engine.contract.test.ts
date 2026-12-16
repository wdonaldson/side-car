// The review engine contract kit, run against the fake. @AC-F00-2.1
import { reviewEngineContract } from '../src/review-engine.kit.js';
import { createFakeEngine } from './fakes/fake-engine.js';

reviewEngineContract('fake engine (metered)', () => createFakeEngine());

reviewEngineContract('fake engine (unmetered, diff only)', () => createFakeEngine({ metered: false }));
