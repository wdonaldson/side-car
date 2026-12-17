import type { FocusStateStore, NewAway, NewFollowUp, NewHide, NewSnooze } from '@prdash/contracts';
import { describe, expect, it } from 'vitest';

/**
 * The behaviour every Focus state store must have (F03 T003, AC-F03-6.3): one active snooze and hide per PR, an undo that keeps
 * the row, one away per owner, held requests marked routed once, and a source's PR keys forgotten. Run it over each adapter from
 * a `*.test.ts` file; it is not a test itself. Fictional data throughout.
 */
const HOUR = 3_600_000;
const PR = 'github:contoso/payments#101';
const OTHER = 'github:contoso/docs-site#7';

export const snooze = (over: Partial<NewSnooze> = {}): NewSnooze => ({
  id: 'S1', ownerId: 'me', prKey: PR, untilKind: 'author-push', wakeAt: null, baseHeadSha: 'abc123', sinceSeq: 40, createdAt: 1_000, ...over,
});
const hide = (over: Partial<NewHide> = {}): NewHide => ({ id: 'H1', ownerId: 'me', subject: `pr:${PR}`, untilAt: 1_000 + HOUR, createdAt: 1_000, ...over });
const followUp = (over: Partial<NewFollowUp> = {}): NewFollowUp => ({ id: 'F1', ownerId: 'me', prKey: PR, note: 'Ask about the retry limit', dueAt: null, origin: 'remind-me', createdAt: 1_000, ...over });
const away = (over: Partial<NewAway> = {}): NewAway => ({ id: 'A1', ownerId: 'me', startedAt: 1_000, untilAt: 1_000 + 24 * HOUR, backupPersonId: 'p-quinn', ...over });

export function focusStateStoreSuite(label: string, make: () => FocusStateStore): void {
  describe(`the Focus state store: ${label}`, () => {
    describe('snooze', () => {
      it('holds a PR until it wakes, and says so while it holds', async () => {
        const store = make();
        const first = await store.snooze(snooze());
        expect(first).toEqual({ created: true, row: { ...snooze(), wokeAt: null, wokeReason: null } });
        expect(await store.activeSnoozes('me')).toEqual([first.row]);
        expect(await store.activeSnoozes('you')).toEqual([]);
      });

      it('answers the first snooze when the same PR is snoozed again, so a double click changes nothing', async () => {
        const store = make();
        await store.snooze(snooze());
        const again = await store.snooze(snooze({ id: 'S2', untilKind: 'for-hours', wakeAt: 5_000 }));
        expect(again.created).toBe(false);
        expect(again.row.id).toBe('S1');
        expect(await store.activeSnoozes('me')).toHaveLength(1);
      });

      it('wakes with the reason the wake function decided, and keeps the row', async () => {
        const store = make();
        await store.snooze(snooze({ untilKind: 'checks-pass', wakeAt: 9_000 }));
        const woke = await store.wake('me', PR, 2_000, 'fallback');
        expect(woke).toMatchObject({ id: 'S1', wokeAt: 2_000, wokeReason: 'fallback' });
        expect(await store.activeSnoozes('me')).toEqual([]);
        expect(await store.wake('me', PR, 3_000, 'event')).toBeUndefined();
      });

      it('undoes a snooze with the reason undo, and the PR can be snoozed again afterwards', async () => {
        const store = make();
        await store.snooze(snooze());
        expect(await store.unsnooze('me', PR, 1_500)).toMatchObject({ wokeReason: 'undo', wokeAt: 1_500 });
        expect(await store.unsnooze('me', PR, 1_600)).toBeUndefined();
        expect((await store.snooze(snooze({ id: 'S2', createdAt: 2_000 }))).created).toBe(true);
      });

      it('needs a wake time for the two timed choices, and none for the two event choices', async () => {
        const store = make();
        await expect(store.snooze(snooze({ untilKind: 'for-hours', wakeAt: null }))).rejects.toThrow();
        await expect(store.snooze(snooze({ untilKind: 'tomorrow', wakeAt: null }))).rejects.toThrow();
        await expect(store.snooze(snooze({ untilKind: 'reply-to-me', wakeAt: null }))).resolves.toMatchObject({ created: true });
      });

      it('lists active snoozes oldest first and only for the owner asked about', async () => {
        const store = make();
        await store.snooze(snooze({ id: 'S2', prKey: OTHER, createdAt: 2_000 }));
        await store.snooze(snooze({ id: 'S1', createdAt: 1_000 }));
        await store.snooze(snooze({ id: 'S3', ownerId: 'you', createdAt: 500 }));
        expect((await store.activeSnoozes('me')).map((r) => r.id)).toEqual(['S1', 'S2']);
      });
    });

    describe('hide', () => {
      it('hides a PR or a system item for its hour and shows it again when the hour has passed, with no wake event', async () => {
        const store = make();
        await store.hide(hide());
        await store.hide(hide({ id: 'H2', subject: 'alert:credential-expiring' }));
        expect((await store.activeHides('me', 1_000 + HOUR - 1)).map((h) => h.id)).toEqual(['H1', 'H2']);
        expect(await store.activeHides('me', 1_000 + HOUR)).toEqual([]);
        expect(await store.expireHides('me', 1_000 + HOUR)).toBe(2);
        expect(await store.expireHides('me', 1_000 + HOUR)).toBe(0);
      });

      it('answers the first hide when the subject is hidden again, and unhides on request', async () => {
        const store = make();
        await store.hide(hide());
        expect(await store.hide(hide({ id: 'H2', createdAt: 1_100, untilAt: 1_100 + HOUR }))).toMatchObject({ created: false, row: { id: 'H1' } });
        expect(await store.unhide('me', `pr:${PR}`, 1_200)).toBe(true);
        expect(await store.unhide('me', `pr:${PR}`, 1_300)).toBe(false);
        expect(await store.activeHides('me', 1_300)).toEqual([]);
        expect((await store.hide(hide({ id: 'H3', createdAt: 1_400, untilAt: 1_400 + HOUR }))).created).toBe(true);
      });

      it('starts a new hide when the subject is hidden again after its hour has passed, and keeps the old one as cleared', async () => {
        const store = make();
        await store.hide(hide());
        const later = 1_000 + HOUR + 5;
        // Nothing has run expireHides: the old hide is still marked active, but it is not holding.
        const again = await store.hide(hide({ id: 'H2', createdAt: later, untilAt: later + HOUR }));
        expect(again).toMatchObject({ created: true, row: { id: 'H2' } });
        expect((await store.activeHides('me', later)).map((h) => h.id)).toEqual(['H2']);
        expect(await store.expireHides('me', later)).toBe(0);
        expect(await store.hide(hide({ id: 'H3', createdAt: later + 1, untilAt: later + 1 + HOUR }))).toMatchObject({ created: false, row: { id: 'H2' } });
      });

      it('refuses a subject that is neither a PR nor an alert, and a hide that ends before it starts', async () => {
        const store = make();
        await expect(store.hide(hide({ subject: 'whatever' }))).rejects.toThrow();
        await expect(store.hide(hide({ untilAt: 1_000 }))).rejects.toThrow();
      });
    });

    describe('follow-ups', () => {
      it('lists open reminders soonest due first, with no due date last, and drops one when it is done', async () => {
        const store = make();
        await store.addFollowUp(followUp({ id: 'F1', dueAt: null, createdAt: 1 }));
        await store.addFollowUp(followUp({ id: 'F2', dueAt: 9_000, createdAt: 2 }));
        await store.addFollowUp(followUp({ id: 'F3', dueAt: 5_000, createdAt: 3, prKey: null, origin: 'not-me' }));
        expect((await store.followUps('me')).map((f) => f.id)).toEqual(['F3', 'F2', 'F1']);
        expect(await store.completeFollowUp('me', 'F3', 4_000)).toBe(true);
        expect(await store.completeFollowUp('me', 'F3', 4_100)).toBe(false);
        expect(await store.completeFollowUp('you', 'F2', 4_100)).toBe(false);
        expect((await store.followUps('me')).map((f) => f.id)).toEqual(['F2', 'F1']);
      });

      it('keeps the note as the user wrote it, quotes and markup included, and refuses an empty or over-long one', async () => {
        const store = make();
        const note = '<b>"Ask"</b> about \'retry\' & 100% of it';
        expect(await store.addFollowUp(followUp({ note }))).toMatchObject({ note, doneAt: null });
        expect((await store.followUps('me'))[0]?.note).toBe(note);
        await expect(store.addFollowUp(followUp({ id: 'F2', note: '' }))).rejects.toThrow();
        await expect(store.addFollowUp(followUp({ id: 'F3', note: 'x'.repeat(201) }))).rejects.toThrow();
        await expect(store.addFollowUp(followUp({ id: 'F4', note: 'x'.repeat(200) }))).resolves.toMatchObject({ id: 'F4' });
      });
    });

    describe('away', () => {
      it('starts at most one away per owner, and says which is active', async () => {
        const store = make();
        const started = await store.startAway(away());
        expect(started).toEqual({ ok: true, row: { ...away(), endedAt: null, endedBy: null } });
        expect(await store.startAway(away({ id: 'A2' }))).toMatchObject({ ok: false, reason: 'already-away', active: { id: 'A1' } });
        expect(await store.startAway(away({ id: 'A3', ownerId: 'you' }))).toMatchObject({ ok: true });
        expect(await store.activeAway('me')).toMatchObject({ id: 'A1' });
      });

      it('ends by the user or by expiry, keeps the row, and lets the owner go away again', async () => {
        const store = make();
        await store.startAway(away());
        expect(await store.endAway('me', 5_000, 'user')).toMatchObject({ id: 'A1', endedAt: 5_000, endedBy: 'user' });
        expect(await store.activeAway('me')).toBeUndefined();
        expect(await store.endAway('me', 6_000, 'expired')).toBeUndefined();
        expect((await store.startAway(away({ id: 'A2', startedAt: 7_000, untilAt: 8_000 }))).ok).toBe(true);
      });

      it('changes the backup while away, and not otherwise', async () => {
        const store = make();
        expect(await store.setAwayBackup('me', 'p-sam')).toBeUndefined();
        await store.startAway(away());
        expect(await store.setAwayBackup('me', 'p-sam')).toMatchObject({ backupPersonId: 'p-sam' });
        expect((await store.activeAway('me'))?.backupPersonId).toBe('p-sam');
      });

      it('refuses an away that ends before it starts or lasts more than 30 days, and accepts exactly 30', async () => {
        const store = make();
        await expect(store.startAway(away({ untilAt: 1_000 }))).rejects.toThrow();
        await expect(store.startAway(away({ untilAt: 1_000 + 30 * 24 * HOUR + 1 }))).rejects.toThrow();
        await expect(store.startAway(away({ untilAt: 1_000 + 30 * 24 * HOUR }))).resolves.toMatchObject({ ok: true });
      });

      it('marks a held request routed once, so the list does not offer the click twice', async () => {
        const store = make();
        await store.startAway(away());
        const route = { awayId: 'A1', prKey: PR, routedAt: 2_000, actionId: 'act-1' };
        expect(await store.markRouted(route)).toBe(true);
        expect(await store.markRouted({ ...route, routedAt: 2_500, actionId: 'act-2' })).toBe(false);
        expect(await store.routed('A1')).toEqual([route]);
        await expect(store.markRouted({ ...route, awayId: 'nope', prKey: OTHER })).rejects.toThrow();
      });
    });

    describe('forgetting a source’s PRs', () => {
      it('removes those PR keys from every table, keeps the follow-up note, and leaves other PRs and alerts alone', async () => {
        const store = make();
        await store.snooze(snooze());
        await store.snooze(snooze({ id: 'S2', prKey: OTHER }));
        await store.hide(hide());
        await store.hide(hide({ id: 'H2', subject: 'alert:worker-down' }));
        await store.addFollowUp(followUp());
        await store.startAway(away());
        await store.markRouted({ awayId: 'A1', prKey: PR, routedAt: 2_000, actionId: 'act-1' });

        expect(await store.forgetPrs([PR])).toBe(4);

        expect((await store.activeSnoozes('me')).map((s) => s.prKey)).toEqual([OTHER]);
        expect((await store.activeHides('me', 2_000)).map((h) => h.subject)).toEqual(['alert:worker-down']);
        expect(await store.followUps('me')).toMatchObject([{ id: 'F1', prKey: null, note: 'Ask about the retry limit' }]);
        expect(await store.routed('A1')).toEqual([]);
        expect(await store.forgetPrs([])).toBe(0);
      });
    });
  });
}
