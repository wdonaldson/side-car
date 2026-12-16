// Notification channel extension point. Section: notifications. See ADR-0013.
// Channels deliver; they never post to a platform (a nudge is an action, through `actions`).

import type { Extension, Explanation } from './extension.js';

export const NOTIFICATION_CHANNEL_CONTRACT_VERSION = '1.0.0';

export interface NetworkDestination { host: string; purpose: string } // [] for desktop and in-app

export type Message =
  | { kind: 'digest'; day: string; sections: readonly { title: string; items: readonly string[] }[] }
  | { kind: 'alert'; dedupeKey: string; title: string; body: string; why: Explanation; link: string };

export interface NotificationChannel extends Extension {
  readonly contract: 'notification-channel';
  readonly destinations: readonly NetworkDestination[];   // any beyond the platforms and engine needs a Global opt-in
  readonly defaultOn: false;                               // every channel is opt-in (principle VIII)
  available(): Promise<{ ok: boolean; detail: string }>;   // e.g. OS notification permission
  deliver(msg: Message): Promise<{ delivered: boolean; detail?: string }>;
}
