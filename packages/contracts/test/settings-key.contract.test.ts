// The settings key (the real keys run it in server/test/registered-contracts.test.ts) contract kit, run against the smallest correct implementation (fakes/extension-points.ts). @AC-F00-2.1

import { settingKeysContract } from '../src/settings-key.kit.js';
import { createFakeSettingsRegistry, sampleKeys } from './fakes/extension-points.js';

settingKeysContract('sample keys', () => ({ definitions: sampleKeys, registry: createFakeSettingsRegistry }));
