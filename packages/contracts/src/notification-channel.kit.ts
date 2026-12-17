// Contract test kit for NotificationChannel (ADR-0013). Run it against every channel. It imports vitest, so only test files import
// it: reachable as `@prdash/contracts/kits/notification-channel`, never from the barrel.

import { describe, expect, it } from 'vitest';
import { channelProblems, explanationProblems } from './extension-shapes.kit.js';
import { expectNoProblems, expectRegistersAtHostVersion } from './kit-support.js';
import { NOTIFICATION_CHANNEL_CONTRACT_VERSION, type Message, type NotificationChannel } from './notification-channel.js';

export type ChannelFactory = () => NotificationChannel | Promise<NotificationChannel>;

const DIGEST: Message = { kind: 'digest', day: '2026-12-16', sections: [{ title: 'Waiting on you', items: ['acme/api#1: Add paging'] }] };
const ALERT: Message = { kind: 'alert', dedupeKey: 'kit-alert-1', title: 'Review requested', body: 'acme/api#1 needs you.', why: { text: 'You are a requested reviewer.' }, link: '#tab=focus' };

export function notificationChannelContract(name: string, factory: ChannelFactory): void {
  describe(`NotificationChannel contract: ${name}`, () => {
    it('registers at the host contract version', async () => {
      expectRegistersAtHostVersion(await factory(), 'notification-channel', NOTIFICATION_CHANNEL_CONTRACT_VERSION);
    });

    it('is opt-in and names every destination it sends to', async () => {
      expectNoProblems(channelProblems(await factory()));
    });

    it('says whether it can deliver, with a reason', async () => {
      const a = await (await factory()).available();
      expect(typeof a.ok).toBe('boolean');
      expect(typeof a.detail).toBe('string');
    });

    it('delivers a digest and an alert, and reports the result instead of throwing', async () => {
      const channel = await factory();
      expectNoProblems(explanationProblems(ALERT.kind === 'alert' ? ALERT.why : undefined, 'alert.why'));
      for (const msg of [DIGEST, ALERT]) {
        const r = await channel.deliver(msg);
        expect(typeof r.delivered, msg.kind).toBe('boolean');
        if (r.detail !== undefined) expect(typeof r.detail, msg.kind).toBe('string');
      }
    });
  });
}
