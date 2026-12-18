// @vitest-environment jsdom
import './test-setup.js';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@prdash/shared';
import { describe, expect, it, vi } from 'vitest';
import { FACTS, SMALL_DOCS, fakeCriteriaApi } from './criteria-fixtures.js';
import { History } from './History.js';

// F17 T021 (AC-F17-1.3): the history of a criterion, an old version read beside the current one, Restore as a new latest version. Fictional data.

const SMALL = 'view.custom.small-docs';
const mount = (over: { api?: ReturnType<typeof fakeCriteriaApi>; dirty?: boolean; locked?: boolean; latest?: number } = {}) => {
  const api = over.api ?? fakeCriteriaApi({ latest: { [SMALL]: 4 } });
  const onRestored = vi.fn();
  render(<History api={api} id={SMALL} facts={FACTS.facts} current={SMALL_DOCS} latest={over.latest ?? 4} locked={over.locked ?? false} dirty={over.dirty ?? false} onRestored={onRestored} />);
  return { api, onRestored };
};
const show = async (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: 'Show history' }));

describe('the history', () => {
  it('asks nothing until it is opened, then lists the versions newest first with what was done, by whom and when', async () => {
    const user = userEvent.setup();
    const { api } = mount();
    expect(screen.getByText(/Every save, restore and reset is kept/)).toBeInTheDocument();
    expect(await Promise.resolve(api.restores)).toHaveLength(0);
    await show(user);
    const list = await screen.findByRole('list', { name: 'Versions, newest first' });
    const rows = within(list).getAllByRole('group').filter((g) => /^Version \d, /.test(g.getAttribute('aria-label') ?? ''));
    expect(rows.map((r) => r.getAttribute('aria-label')?.split(',')[0])).toEqual(['Version 4', 'Version 3', 'Version 2', 'Version 1']);
    expect(rows[0]?.getAttribute('aria-label')).toMatch(/^Version 4, saved, you, /);
    expect(rows[1]?.getAttribute('aria-label')).toMatch(/^Version 3, restored from version 1, you, /);
    expect(within(rows[0] as HTMLElement).getByText('Current')).toBeInTheDocument();
    expect(within(rows[0] as HTMLElement).getByText('You')).toBeInTheDocument();
    expect(within(rows[0] as HTMLElement).getByText((_, el) => el?.tagName === 'TIME')).toHaveAttribute('datetime', expect.stringMatching(/^\d{4}-\d\d-\d\dT/));
  });

  it('opens a version read only beside the current one, with each difference said in words', async () => {
    const user = userEvent.setup();
    mount();
    await show(user);
    await user.click(await screen.findByRole('button', { name: 'Open version 1' }));
    const compare = within(screen.getByRole('group', { name: 'Version 1 compared with the current version' }));
    expect(compare.getByText('Read only. A line marked as only in one of them is a difference.')).toBeInTheDocument();
    // The cap on changed lines is 10 in version 1 and 50 now: each line is marked in words as only in its own.
    expect(compare.getByText(/Changed lines is at most 10/)).toHaveTextContent('Only in version 1: Changed lines is at most 10');
    expect(compare.getByText(/Changed lines is at most 50/)).toHaveTextContent('Only in the current version: Changed lines is at most 50');
    // What is the same is not marked.
    expect(compare.getAllByText(/^Status: on$/)).toHaveLength(2);
    expect(compare.getAllByText(/^Status: on$/)[0]).not.toHaveTextContent('Only in');
    await user.click(screen.getByRole('button', { name: 'Close version 1' }));
    expect(screen.queryByRole('group', { name: /compared with the current/ })).not.toBeInTheDocument();
  });

  it('says there is no difference when a version is the current one', async () => {
    const user = userEvent.setup();
    mount();
    await show(user);
    await user.click(await screen.findByRole('button', { name: 'Open version 4' }));
    expect(screen.getByText('There is no difference.')).toBeInTheDocument();
  });

  it('restores an old version as a new latest version, from the version it just read, and tells the editor', async () => {
    const user = userEvent.setup();
    const { api, onRestored } = mount();
    await show(user);
    await user.click(await screen.findByRole('button', { name: 'Restore version 2' }));
    expect(await screen.findByText('Restored version 2 as version 5. The queue and every view use it now.')).toBeInTheDocument();
    expect(api.restores).toEqual([{ criterionId: SMALL, scope: { level: 'global', key: 'global' }, toVersion: 2, fromVersion: 4 }]);
    expect(onRestored).toHaveBeenCalledTimes(1);
    // the history is read again: the restore is its newest row, and the older rows are as they were
    const list = await screen.findByRole('list', { name: 'Versions, newest first' });
    await waitFor(() => expect(within(list).getAllByRole('group', { name: /^Version \d, /u })[0]).toHaveAccessibleName(/^Version 5, restored from version 2, you, /));
    expect(within(list).getAllByRole('group', { name: /^Version \d, /u })).toHaveLength(5);
  });

  it('will not restore the current version, and says why in the shell\'s way', async () => {
    const user = userEvent.setup();
    mount();
    await show(user);
    const button = await screen.findByRole('button', { name: 'Restore version 4' });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveAccessibleDescription('This is the current version.');
    await user.click(button);
    expect(screen.queryByText(/Restored version/)).not.toBeInTheDocument();
  });

  it('says a platform view has nothing to restore', async () => {
    const user = userEvent.setup();
    mount({ locked: true });
    await show(user);
    expect(await screen.findByRole('button', { name: 'Restore version 2' })).toHaveAccessibleDescription('A platform view has no versions to restore.');
  });

  it('asks before a restore drops edits that are not saved', async () => {
    const user = userEvent.setup();
    const { api, onRestored } = mount({ dirty: true });
    await show(user);
    await user.click(await screen.findByRole('button', { name: 'Restore version 2' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/drops those changes/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(api.restores).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Restore version 2' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Restore' }));
    expect(await screen.findByText(/Restored version 2 as version 5/)).toBeInTheDocument();
    expect(onRestored).toHaveBeenCalled();
  });

  it('says when a restore is refused because the old value no longer passes today\'s checks, and changes nothing', async () => {
    const user = userEvent.setup();
    const api = fakeCriteriaApi({ latest: { [SMALL]: 4 }, refuseRestore: () => [{ criterionId: SMALL, path: 'when.all[0].fact', message: 'size.legacy is not in the fact catalogue' }] });
    const { onRestored } = mount({ api });
    await show(user);
    await user.click(await screen.findByRole('button', { name: 'Restore version 1' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Not restored.');
    expect(alert).toHaveTextContent('size.legacy is not in the fact catalogue');
    expect(onRestored).not.toHaveBeenCalled();
  });

  it('refuses to restore over a save made in another window, and reads the history again', async () => {
    const user = userEvent.setup();
    const { api, onRestored } = mount();
    await show(user);
    const button = await screen.findByRole('button', { name: 'Restore version 2' });
    api.elsewhere(SMALL, SMALL_DOCS);
    await user.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('Version 5 was saved in another window, so nothing was restored.');
    expect(onRestored).not.toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: 'Restore version 5' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('says when it could not read the history and offers to try again', async () => {
    const user = userEvent.setup();
    mount({ api: fakeCriteriaApi({ latest: { [SMALL]: 4 }, failHistory: new ApiError(500, 'internal', 'The history store is busy.') }) });
    await show(user);
    expect(await screen.findByRole('alert')).toHaveTextContent('The history could not be read. The history store is busy.');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('says a criterion with no saved version is the built-in one', async () => {
    const user = userEvent.setup();
    mount({ api: fakeCriteriaApi({ latest: {} }), latest: 0 });
    await show(user);
    expect(await screen.findByText(/There is no saved version yet/)).toBeInTheDocument();
  });

  it('closes again', async () => {
    const user = userEvent.setup();
    mount();
    await show(user);
    await screen.findByRole('list', { name: 'Versions, newest first' });
    await user.click(screen.getByRole('button', { name: 'Hide history' }));
    expect(screen.queryByRole('list', { name: 'Versions, newest first' })).not.toBeInTheDocument();
  });
});
