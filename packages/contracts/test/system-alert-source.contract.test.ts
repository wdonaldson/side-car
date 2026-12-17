// The system alert source contract kit, run against the smallest correct implementation (fakes/extension-points.ts). @AC-F00-2.1

import { systemAlertSourceContract } from '../src/criteria.kit.js';
import { credentialAlerts } from './fakes/extension-points.js';

systemAlertSourceContract('credential expiry', () => credentialAlerts);
