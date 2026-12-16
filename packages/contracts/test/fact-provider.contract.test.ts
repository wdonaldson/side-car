// The fact provider contract kit, run against the smallest correct implementation (fakes/extension-points.ts). @AC-F00-2.1

import { factProviderContract } from '../src/criteria.kit.js';
import type { PrKey } from '../src/storage.js';
import { waitFacts } from './fakes/extension-points.js';

factProviderContract('wait facts', () => ({ provider: waitFacts, pr: 'gh:github.com/acme/api#1' as PrKey }));
