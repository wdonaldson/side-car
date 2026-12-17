// The notification channel contract kit, run against the smallest correct implementation (fakes/extension-points.ts). @AC-F00-2.1

import { notificationChannelContract } from '../src/notification-channel.kit.js';
import { inAppChannel, webhookChannel } from './fakes/extension-points.js';

notificationChannelContract('in-app (no destinations)', () => inAppChannel);
notificationChannelContract('webhook (one named destination, unavailable)', () => webhookChannel);
