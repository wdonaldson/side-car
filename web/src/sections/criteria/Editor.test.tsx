// @vitest-environment jsdom
import './test-setup.js';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError, LIVE_KEY_CRITERIA } from '@prdash/shared';
import { describe, expect, it, vi } from 'vitest';
import { CriteriaPanel } from './CriteriaPanel.js';
import { Editor, type EditorLive } from './Editor.js';
import { CRITERIA, FLOORS, SMALL_DOCS, fakeCriteriaApi } from './criteria-fixtures.js';

// F17 T020 (AC-F17-1.1): the criteria editor, in jsdom over a fake of the criteria routes. Fictional data.

const SMALL = 'view.custom.small-docs';

function mount(opts: Parameters<typeof fakeCriteriaApi>[0] = {}, id = SMALL, live?: EditorLive) {
  const api = fakeCriteriaApi(opts);
  const onClose = vi.fn();
  render(<Editor api={api} id={id} floors={FLOORS} {...(live === undefined ? {} : { live })} onClose={onClose} />);
  return { api, onClose };
}
const cond = (n: number) => screen.findByRole('group', { name: `Condition ${n}` });
const save = () => screen.getByRole('button', { name: 'Save as next version' });

describe('opening a criterion', () => {
  it('shows its name, version and every condition in the form', async () => {
    mount();
    const heading = await screen.findByRole('heading', { name: 'Edit Small docs PRs' });
    // The editor moves focus to its heading from an effect that runs after it is on screen, so wait for it.
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.getByText('view.custom.small-docs, version 4')).toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toHaveValue('Small docs PRs');
    const first = within(await cond(1));
    expect(first.getByLabelText('Fact')).toHaveValue('size.linesChanged');
    expect(first.getByLabelText('Operator')).toHaveValue('lte');
    expect(first.getByLabelText('Number (lines)')).toHaveValue('50');
    expect(within(await cond(2)).getByLabelText('Value')).toHaveValue('passing');
    expect(within(await cond(3)).getByLabelText('Value')).toHaveValue('yes');
    // the file condition sits under "Every changed file where"
    expect(screen.getByText('Every changed file where')).toBeInTheDocument();
    expect(within(await cond(4)).getByLabelText('Patterns')).toHaveValue('docs/**\n*.md');
  });

  it('says a criterion that does not exist does not exist', async () => {
    mount({}, 'view.nope');
    expect(await screen.findByRole('alert')).toHaveTextContent('There is no criterion view.nope');
  });

  it('offers to try again when the read fails', async () => {
    const { api } = mount({ failDetail: new ApiError(500, 'internal', 'The service had a problem.') });
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the criterion');
    expect(api.saves).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('the fact picker', () => {
  it('lists the catalogue by topic with each fact\'s type, and marks the ones not available or deprecated', async () => {
    mount();
    const picker = within(await cond(1)).getByLabelText('Fact');
    expect(within(picker).getByRole('option', { name: 'Changed lines (whole number)' })).toBeInTheDocument();
    expect(within(picker).getByRole('option', { name: 'Work item priority (whole number), not available yet' })).toBeInTheDocument();
    expect(within(picker).getByRole('option', { name: 'Changed files (whole number), deprecated' })).toBeInTheDocument();
    // a per-file fact belongs inside a file condition only
    expect(within(picker).queryByRole('option', { name: /File path/ })).not.toBeInTheDocument();
    expect(within(within(await cond(4)).getByLabelText('Fact')).getByRole('option', { name: 'File path (text)' })).toBeInTheDocument();
  });

  it('says who fills the chosen fact and warns when nothing does yet', async () => {
    const user = userEvent.setup();
    mount();
    const first = within(await cond(1));
    expect(first.getByText(/Filled by sync/)).toBeInTheDocument();
    await user.selectOptions(first.getByLabelText('Fact'), 'workItem.priority');
    expect(first.getByText('Not available yet', { selector: 'span' })).toBeInTheDocument();
  });

  it('changing the fact picks an operator and value of the right type, never carrying a number into a yes or no', async () => {
    const user = userEvent.setup();
    mount();
    const first = within(await cond(1));
    await user.selectOptions(first.getByLabelText('Fact'), 'reviewers.viewerRequested');
    expect(first.getByLabelText('Operator')).toHaveValue('eq');
    expect(first.getByLabelText('Value')).toHaveValue('yes');
    expect(within(first.getByLabelText('Operator')).getAllByRole('option')).toHaveLength(1);
  });

  it('keeps a stored fact the catalogue does not hold, flagged, rather than changing it', async () => {
    const odd = CRITERIA.map((c) => (c.criterion.id === SMALL ? { ...c, criterion: { ...c.criterion, when: { fact: 'size.linez', op: 'lte', value: 5 } } } : c));
    mount({ criteria: odd });
    const first = within(await cond(1));
    expect(first.getByLabelText('Fact')).toHaveValue('size.linez');
    expect(first.getByText(/not in the catalogue/, { selector: 'p' })).toBeInTheDocument();
  });
});

describe('operators and values', () => {
  it('offers only the operators the fact takes and a value input of the operator\'s type', async () => {
    const user = userEvent.setup();
    mount();
    const first = within(await cond(1));
    const ops = within(first.getByLabelText('Operator')).getAllByRole('option').map((o) => o.textContent);
    expect(ops).toEqual(['is', 'is one of', 'is below', 'is at most', 'is above', 'is at least', 'is between']);
    await user.selectOptions(first.getByLabelText('Operator'), 'between');
    expect(first.getByLabelText('From (lines)')).toHaveValue('');
    expect(first.getByLabelText('To (lines)')).toHaveValue('');
  });

  it('a number that is not a number is blank, never 0, and Save waits for it', async () => {
    const user = userEvent.setup();
    const { api } = mount();
    const first = within(await cond(1));
    const box = first.getByLabelText('Number (lines)');
    await user.clear(box);
    expect(save()).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByText('Fill in every value first.', { selector: 'span.crit-hint' })).toBeInTheDocument();
    await user.type(box, 'ten');
    expect(first.getByText('Enter a number.')).toBeInTheDocument();
    await user.click(save());
    expect(api.saves).toHaveLength(0);
    await user.clear(box);
    await user.type(box, '40');
    expect(save()).not.toHaveAttribute('aria-disabled', 'true');
  });

  it('edits a list one entry per line and a pick-several as checkboxes', async () => {
    const user = userEvent.setup();
    const { api } = mount();
    const patterns = within(await cond(4)).getByLabelText('Patterns');
    await user.clear(patterns);
    await user.type(patterns, 'docs/**{Enter}README.md');
    await user.click(save());
    await screen.findByText(/Saved as version 1/);
    expect(api.saves[0]?.criterion.when).toMatchObject({ all: [expect.anything(), expect.anything(), { allFiles: { fact: 'file.path', op: 'glob', value: ['docs/**', 'README.md'] } }] });
  });

  it('shows a value taken from a setting as it is, and lets it be replaced by a fixed one', async () => {
    const user = userEvent.setup();
    const withSetting = CRITERIA.map((c) => (c.criterion.id === SMALL ? { ...c, criterion: { ...c.criterion, when: { fact: 'platform', op: 'in', value: { setting: 'directory.myTeams' } } } } : c));
    mount({ criteria: withSetting });
    const first = within(await cond(1));
    expect(first.getByText('directory.myTeams')).toBeInTheDocument();
    await user.click(first.getByRole('button', { name: 'Use a fixed value' }));
    expect(first.getByRole('group', { name: 'Any of' })).toBeInTheDocument();
  });
});

describe('saving', () => {
  it('saves the edit at Global as the next version, naming the version it started from, and never sends a version of its own making', async () => {
    const user = userEvent.setup();
    const { api } = mount({ latest: { [SMALL]: 4 } });
    const first = within(await cond(1));
    const box = first.getByLabelText('Number (lines)');
    await user.clear(box);
    await user.type(box, '33');
    await user.click(save());
    expect(await screen.findByText('Saved as version 5. The queue and every view use it now.')).toBeInTheDocument();
    expect(api.saves).toHaveLength(1);
    expect(api.saves[0]).toMatchObject({ scope: { level: 'global', key: 'global' }, fromVersion: 4 });
    expect(api.saves[0]?.criterion.id).toBe(SMALL);
    expect(api.saves[0]?.criterion.version).toBe(4); // the stored one, untouched: the service numbers the next
    expect((api.saves[0]?.criterion.when as { all: { value: number }[] }).all[0]?.value).toBe(33);
    expect(screen.getByText('view.custom.small-docs, version 5')).toBeInTheDocument();
    // the next save starts from the version just written
    await user.clear(box);
    await user.type(box, '34');
    await user.click(save());
    await waitFor(() => expect(api.saves).toHaveLength(2));
    expect(api.saves[1]?.fromVersion).toBe(5);
  });

  it('turns a criterion off and renames it', async () => {
    const user = userEvent.setup();
    const { api } = mount();
    await screen.findByLabelText('Name');
    await user.clear(screen.getByLabelText('Name'));
    await user.type(screen.getByLabelText('Name'), 'Docs only');
    await user.click(screen.getByRole('checkbox', { name: /^On/ }));
    await user.click(save());
    await screen.findByText(/Saved as version/);
    expect(api.saves[0]?.criterion).toMatchObject({ label: 'Docs only', enabled: false });
  });

  it('will not save what has not changed, and says so', async () => {
    const user = userEvent.setup();
    const { api } = mount();
    await screen.findByLabelText('Name');
    expect(save()).toHaveAttribute('aria-disabled', 'true');
    expect(save()).toHaveAccessibleDescription('Nothing has changed yet.');
    await user.click(save());
    expect(api.saves).toHaveLength(0);
  });

  it('shows each reason of a refused save under its condition and names the floor that refused it', async () => {
    const user = userEvent.setup();
    const { api } = mount({
      refuse: () => [
        { criterionId: SMALL, path: 'when.all[1].any[0].fact', message: 'a fast-path criterion may not use the ai fact "ai.highestSeverity"', floor: 'ai-quarantine' },
        { criterionId: SMALL, path: 'label', message: 'must be a non-empty string' },
      ],
    });
    const second = await cond(2);
    await user.selectOptions(within(second).getByLabelText('Fact'), 'ai.highestSeverity');
    await user.click(save());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Not saved: 2 reasons. Nothing was changed.');
    expect(within(alert).getByText('must be a non-empty string')).toBeInTheDocument();
    // the one that belongs to a condition is under it, with the floor in words
    const under = within(await cond(2));
    expect(under.getByText(/may not use the ai fact "ai.highestSeverity"/)).toBeInTheDocument();
    expect(under.getByText(/Floor: AI findings never make a PR lower risk or part of a fast path\./)).toBeInTheDocument();
    expect(api.saves).toHaveLength(1);
    // the draft is still there
    expect(within(await cond(2)).getByLabelText('Fact')).toHaveValue('ai.highestSeverity');
  });

  it('refuses the second of two windows with the newer version shown, and overwrites nothing', async () => {
    const user = userEvent.setup();
    const { api } = mount({ latest: { [SMALL]: 4 } });
    const box = within(await cond(1)).getByLabelText('Number (lines)');
    api.elsewhere(SMALL, { ...SMALL_DOCS, label: 'Docs, from the other window' });
    await user.clear(box);
    await user.type(box, '20');
    await user.click(save());
    const alert = await screen.findByText(/Version 5 was saved in another window\./);
    expect(alert.closest('[role="alert"]')).toHaveTextContent('Yours started from version 4. Nothing was overwritten.');
    expect(api.saves).toHaveLength(1);

    // choosing to load the newer one drops the edits
    await user.click(screen.getByRole('button', { name: 'Load version 5 and drop my edits' }));
    await waitFor(() => expect(screen.getByLabelText('Name')).toHaveValue('Docs, from the other window'));
    expect(screen.getByText('view.custom.small-docs, version 5')).toBeInTheDocument();
  });

  it('lets the person keep their edits on top of the newer version, once told', async () => {
    const user = userEvent.setup();
    const { api } = mount({ latest: { [SMALL]: 4 } });
    const box = within(await cond(1)).getByLabelText('Number (lines)');
    api.elsewhere(SMALL, SMALL_DOCS);
    await user.clear(box);
    await user.type(box, '20');
    await user.click(save());
    await user.click(await screen.findByRole('button', { name: 'Keep my edits and start from version 5' }));
    await user.click(save());
    await screen.findByText(/Saved as version 6/);
    expect(api.saves[1]?.fromVersion).toBe(5);
  });

  it('says so when the service does not answer, and keeps the edits', async () => {
    const user = userEvent.setup();
    const api = fakeCriteriaApi();
    api.saveCriterion = () => Promise.reject(new ApiError(500, 'internal', 'The service had a problem.'));
    render(<Editor api={api} id={SMALL} floors={FLOORS} onClose={() => undefined} />);
    await user.type(await screen.findByLabelText('Description'), ' More.');
    await user.click(save());
    expect(await screen.findByRole('alert')).toHaveTextContent('The service had a problem. Nothing was saved.');
    expect(screen.getByLabelText('Description')).toHaveValue('Small changes that only touch documentation. More.');
  });
});

describe('a locked platform view', () => {
  it('opens read only and says why, with the save control disabled and describing the reason', async () => {
    const user = userEvent.setup();
    const { api } = mount({}, 'view.github');
    expect(await screen.findByRole('heading', { name: 'View GitHub' })).toBeInTheDocument();
    expect(screen.getByText('Locked, read only')).toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toBeDisabled();
    expect(within(await cond(1)).getByLabelText('Fact')).toBeDisabled();
    expect(save()).toHaveAttribute('aria-disabled', 'true');
    expect(save()).toHaveAccessibleDescription(/platform view: it is listed so you can ask why/);
    await user.click(save());
    expect(api.saves).toHaveLength(0);
  });
});

describe('leaving', () => {
  it('goes straight back when nothing changed', async () => {
    const user = userEvent.setup();
    const { onClose } = mount();
    await user.click(await screen.findByRole('button', { name: 'Back to the list' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('asks before dropping edits, and keeps them if told to stay', async () => {
    const user = userEvent.setup();
    const { onClose } = mount();
    await user.type(await screen.findByLabelText('Description'), ' More.');
    await user.click(screen.getByRole('button', { name: 'Back to the list' }));
    const dialog = await screen.findByRole('dialog', { name: 'Discard your changes' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Back to the list' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Discard changes' }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe('a change made elsewhere', () => {
  function liveChannel() {
    const listeners = new Set<(keys: readonly string[]) => void>();
    const subscribe: EditorLive = (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    };
    return {
      subscribe,
      // The editor listens from an effect that runs after the form is on screen, so wait for it to be listening: a message sent before is lost, as it would be in the browser.
      say: async () => {
        await waitFor(() => expect(listeners.size).toBeGreaterThan(0));
        act(() => listeners.forEach((l) => l([LIVE_KEY_CRITERIA])));
      },
    };
  }

  it('is taken in place when the form is untouched', async () => {
    const live = liveChannel();
    const { api } = mount({ latest: { [SMALL]: 4 } }, SMALL, live.subscribe);
    await screen.findByLabelText('Name');
    api.elsewhere(SMALL, { ...SMALL_DOCS, label: 'Renamed elsewhere' });
    await live.say();
    await waitFor(() => expect(screen.getByLabelText('Name')).toHaveValue('Renamed elsewhere'));
  });

  it('is announced, not forced on a form with edits', async () => {
    const user = userEvent.setup();
    const live = liveChannel();
    const { api } = mount({ latest: { [SMALL]: 4 } }, SMALL, live.subscribe);
    await user.type(await screen.findByLabelText('Description'), ' More.');
    api.elsewhere(SMALL, { ...SMALL_DOCS, label: 'Renamed elsewhere' });
    await live.say();
    expect(await screen.findByText(/Version 5 was saved in another window\./)).toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toHaveValue('Small docs PRs');
    expect(screen.getByLabelText('Description')).toHaveValue('Small changes that only touch documentation. More.');
  });
});

describe('opened from the panel', () => {
  it('opens the criterion the address names, and Edit on a row opens that one', async () => {
    const user = userEvent.setup();
    const asked: (string | undefined)[] = [];
    const api = fakeCriteriaApi();
    const { rerender } = render(<CriteriaPanel api={api} crit="view.waiting-on-me" onCrit={(id) => asked.push(id)} />);
    expect(await screen.findByRole('heading', { name: 'Edit Waiting on me' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to the list' }));
    expect(asked).toEqual([undefined]);
    expect(await screen.findByRole('listitem', { name: 'Waiting on me' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Edit Past p75 wait' }));
    expect(await screen.findByRole('heading', { name: 'Edit Past p75 wait' })).toBeInTheDocument();
    expect(asked).toEqual([undefined, 'view.past-p75-wait']);
    // the address moving on (Back) closes it
    rerender(<CriteriaPanel api={api} crit={undefined} onCrit={(id) => asked.push(id)} />);
    expect(await screen.findByRole('listitem', { name: 'Waiting on me' })).toBeInTheDocument();
  });

  it('lists a platform view with View, and Edit disabled with its reason; the floors have Edit disabled too', async () => {
    const user = userEvent.setup();
    render(<CriteriaPanel api={fakeCriteriaApi()} />);
    const github = within(await screen.findByRole('listitem', { name: 'GitHub' }));
    expect(github.getByRole('button', { name: 'Edit GitHub' })).toHaveAttribute('aria-disabled', 'true');
    expect(github.getByRole('button', { name: 'Edit GitHub' })).toHaveAccessibleDescription(/cannot be changed/);
    await user.click(github.getByRole('button', { name: 'View GitHub' }));
    expect(await screen.findByRole('heading', { name: 'View GitHub' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to the list' }));
    const floors = within(await screen.findByRole('list', { name: 'Floors' }));
    const edits = floors.getAllByRole('button', { name: /^Edit floor/ });
    expect(edits).toHaveLength(2);
    for (const b of edits) {
      expect(b).toHaveAttribute('aria-disabled', 'true');
      expect(b).toHaveAccessibleDescription(/part of the product/);
    }
  });
});
