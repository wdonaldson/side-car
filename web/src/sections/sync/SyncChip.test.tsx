// @vitest-environment jsdom
import './test-setup.js';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { chipView } from './chip-state.js';
import { CHIP_NOW, FAILED, PARTIAL, fakeSync, status } from './chip-fixtures.js';
import { SyncChip } from './SyncChip.js';

// F01 US2 (T019): the Synced chip. The service is faked at the status and Sync now routes.

const show = (fake: ReturnType<typeof fakeSync>, extra: Partial<Parameters<typeof SyncChip>[0]> = {}) =>
  render(<SyncChip api={fake.api} live={fake.live} now={() => CHIP_NOW} refreshMs={60_000} watchMs={20} {...extra} />);
const chip = () => screen.getByRole('button', { name: /sync/i });
const says = (text: string) => waitFor(() => expect(chip()).toHaveTextContent(text));

describe('what the chip says', () => {
  it('[AC-F01-2.1] shows the time since the last good sync', async () => {
    show(fakeSync([status('synced')]));
    await says('Synced 4 minutes ago');
    expect(chip()).toHaveAttribute('data-state', 'synced');
  });

  it('says syncing, partial with when it retries, stale with its age, failed, and not yet', async () => {
    const cases: [ReturnType<typeof status>, RegExp][] = [
      [status('syncing'), /^Syncing…/],
      [PARTIAL, /^Partial sync, retrying at \d{1,2}:\d{2}/],
      [status('stale'), /^Stale: synced 40 minutes ago/],
      [FAILED, /^Sync failed/],
      [status('never'), /^Not synced yet/],
    ];
    for (const [s, text] of cases) {
      const { unmount } = show(fakeSync([s]));
      await waitFor(() => expect(chip()).toHaveAttribute('data-state', s.state));
      expect(chip()).toHaveTextContent(text);
      unmount();
    }
  });

  it('lets the worst source decide, and lists every source for a screen reader', async () => {
    show(fakeSync([status('synced'), { ...FAILED, sourceId: 'ado:dev.azure.com/contoso', displayName: 'contoso' }]));
    await waitFor(() => expect(chip()).toHaveAttribute('data-state', 'failed'));
    const list = screen.getByRole('list', { hidden: true });
    expect(list).toHaveTextContent('github.com: synced 4 minutes ago');
    expect(list).toHaveTextContent('contoso: sync failed (could not reach the host)');
  });

  it('shows the oldest good sync when every source is fine', () => {
    const view = chipView([status('synced'), { ...status('synced'), sourceId: 'b', lastGoodSyncAt: CHIP_NOW - 20 * 60_000 }], CHIP_NOW);
    expect(view.label).toBe('Synced 20 minutes ago');
  });

  it('shows nothing when no source is connected, and keeps what it has when a read fails', async () => {
    const none = fakeSync([]);
    const first = show(none);
    await waitFor(() => expect(none.calls.status).toBe(1));
    expect(first.container).toBeEmptyDOMElement();
    first.unmount();

    const flaky = fakeSync([status('synced')]);
    show(flaky);
    await says('Synced 4 minutes ago');
    flaky.api.syncStatus = async () => {
      throw new Error('down');
    };
    await act(async () => flaky.push(['sync.status']));
    expect(chip()).toHaveTextContent('Synced 4 minutes ago');
  });
});

describe('Sync now', () => {
  it('[AC-F01-2.2] runs a poll when clicked, shows syncing, and updates when it finishes', async () => {
    const fake = fakeSync([status('synced')], { onNow: (set) => set([status('syncing')]) });
    show(fake);
    await says('Synced 4 minutes ago');
    await userEvent.click(chip());
    expect(fake.calls.now).toBe(1);
    expect(fake.asked).toEqual([{}]);
    await waitFor(() => expect(chip()).toHaveAttribute('data-state', 'syncing'));
    expect(chip()).toHaveAttribute('aria-busy', 'true');
    fake.set([status('synced', { lastGoodSyncAt: CHIP_NOW + 1000, staleAgeMs: 0 })]);
    await waitFor(() => expect(chip()).toHaveAttribute('data-state', 'synced'));
    expect(chip()).not.toHaveAttribute('aria-busy');
  });

  it('does not start a second poll while one runs', async () => {
    const fake = fakeSync([status('syncing')]);
    show(fake);
    await waitFor(() => expect(chip()).toHaveAttribute('data-state', 'syncing'));
    await userEvent.click(chip());
    expect(fake.calls.now).toBe(0);
  });

  it('says so when the click could not start a poll, and leaves the chip as it was', async () => {
    const fake = fakeSync([status('synced')], { failNow: true });
    show(fake);
    await says('Synced 4 minutes ago');
    await userEvent.click(chip());
    expect(await screen.findByText('Could not start a sync: The service could not queue the poll.')).toBeInTheDocument();
    expect(chip()).toHaveAttribute('data-state', 'synced');
  });

  it('stops waiting when the poll ends partial or failed', async () => {
    const fake = fakeSync([status('synced')], { onNow: (set) => set([PARTIAL]) });
    show(fake);
    await says('Synced 4 minutes ago');
    await userEvent.click(chip());
    await waitFor(() => expect(chip()).toHaveAttribute('data-state', 'partial'));
    expect(chip()).not.toHaveAttribute('aria-busy');
  });
});

describe('the network is down', () => {
  it('[AC-F01-3.2] stops waiting when the poll could not reach the platform, and says the data is stale and why', async () => {
    const offline = status('stale', { reason: 'platform unreachable' });
    const fake = fakeSync([status('synced')], { onNow: (set) => set([offline]) });
    show(fake);
    await says('Synced 4 minutes ago');
    await userEvent.click(chip());
    await waitFor(() => expect(chip()).toHaveAttribute('data-state', 'stale'));
    expect(chip()).not.toHaveAttribute('aria-busy');
    expect(screen.getByRole('list', { hidden: true })).toHaveTextContent('stale, last synced 40 minutes ago (platform unreachable)');
  });

  it('still waits when the source is stale with no word of a failed poll: the click has not been answered yet', async () => {
    const fake = fakeSync([status('stale')], { onNow: () => undefined });
    show(fake);
    await says('Stale');
    await userEvent.click(chip());
    await new Promise((r) => setTimeout(r, 80));
    expect(chip()).toHaveAttribute('data-state', 'syncing');
  });
});

describe('the live channel', () => {
  it('reads the status again when the service says it changed, and ignores other keys', async () => {
    const fake = fakeSync([status('synced')]);
    show(fake);
    await says('Synced 4 minutes ago');
    const before = fake.calls.status;
    await act(async () => fake.push(['pull-requests']));
    expect(fake.calls.status).toBe(before);
    fake.set([FAILED]);
    await act(async () => fake.push(['sync.status', 'pull-requests']));
    await waitFor(() => expect(chip()).toHaveAttribute('data-state', 'failed'));
  });
});
