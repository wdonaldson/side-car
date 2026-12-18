// @vitest-environment jsdom
import './test-setup.js';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Editor } from './Editor.js';
import { CRITERIA, FLOORS, fakeCriteriaApi } from './criteria-fixtures.js';

// F17 T020 (AC-F17-1.1), slice 2: groups (all, any, not, file conditions) within the limits, and parameters. Fictional data.

const SMALL = 'view.custom.small-docs';

function mount(when?: unknown, extra: Record<string, unknown> = {}, opts: Parameters<typeof fakeCriteriaApi>[0] = {}) {
  const criteria = CRITERIA.map((c) => (c.criterion.id === SMALL ? { ...c, criterion: { ...c.criterion, ...(when === undefined ? {} : { when }), ...extra } } : c));
  const api = fakeCriteriaApi({ criteria, latest: { [SMALL]: 4 }, ...opts });
  render(<Editor api={api} id={SMALL} floors={FLOORS} onClose={() => undefined} />);
  return api;
}
const cond = (n: number) => screen.findByRole('group', { name: `Condition ${n}` });
const save = () => screen.getByRole('button', { name: 'Save as next version' });
async function pick(user: ReturnType<typeof userEvent.setup>, menu: string, item: string | RegExp) {
  await user.click(await screen.findByRole('button', { name: menu }));
  await user.click(await screen.findByRole('menuitem', { name: item }));
}
const saved = async (api: ReturnType<typeof fakeCriteriaApi>, user: ReturnType<typeof userEvent.setup>) => {
  await user.click(save());
  await screen.findByText(/Saved as version/);
  return api.saves[api.saves.length - 1]?.criterion;
};

describe('groups', () => {
  it('names each condition and group, and the controls that change them', async () => {
    mount();
    await cond(1);
    expect(screen.getByRole('group', { name: 'Condition 4' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Group 1: all of these' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Group 2: any of these' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Group 3: not this' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Group 4: every changed file where' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Actions for Group 2' })).toBeInTheDocument();
  });

  it('adds a condition to a group, on a fact a source fills', async () => {
    const user = userEvent.setup();
    const api = mount();
    await cond(1);
    // the root group's own add button is the last one in its box
    await user.click(screen.getAllByRole('button', { name: 'Add a condition' }).at(-1) as HTMLElement);
    const added = within(await cond(5));
    expect(added.getByLabelText('Fact')).toHaveValue('platform');
    expect(added.getByLabelText('Value')).toHaveValue('github');
    const when = (await saved(api, user))?.when as { all: unknown[] };
    expect(when.all).toHaveLength(4);
    expect(when.all[3]).toEqual({ fact: 'platform', op: 'eq', value: 'github' });
  });

  it('adds a group, with one condition in it to start: a file condition reads a per-file fact', async () => {
    const user = userEvent.setup();
    const api = mount({ all: [{ fact: 'size.linesChanged', op: 'lte', value: 50 }] });
    await cond(1);
    await user.click(screen.getByRole('button', { name: 'Add a group' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Any changed file where' }));
    const added = within(await cond(2));
    expect(added.getByLabelText('Fact')).toHaveValue('file.path');
    // a text value starts blank, and Save waits for it
    expect(save()).toHaveAttribute('aria-disabled', 'true');
    await user.type(added.getByLabelText('Value'), 'README.md');
    const when = (await saved(api, user))?.when as { all: unknown[] };
    expect(when.all[1]).toEqual({ anyFile: { fact: 'file.path', op: 'eq', value: 'README.md' } });
  });

  it('turns an all into an any', async () => {
    const user = userEvent.setup();
    const api = mount();
    await cond(1);
    await user.selectOptions(screen.getByLabelText('Group 1: match'), 'any');
    const when = (await saved(api, user))?.when as Record<string, unknown>;
    expect(Object.keys(when)).toEqual(['any']);
  });

  it('removes a condition, and the group it leaves empty', async () => {
    const user = userEvent.setup();
    const api = mount({ all: [{ fact: 'size.linesChanged', op: 'lte', value: 50 }, { any: [{ fact: 'checks.required', op: 'eq', value: 'passing' }] }] });
    await cond(1);
    await pick(user, 'Actions for Condition 2', 'Remove');
    expect(screen.queryByRole('group', { name: 'Condition 2' })).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: /any of these/ })).not.toBeInTheDocument();
    expect((await saved(api, user))?.when).toEqual({ all: [{ fact: 'size.linesChanged', op: 'lte', value: 50 }] });
  });

  it('will not remove the last condition, and says so in the item', async () => {
    const user = userEvent.setup();
    mount({ fact: 'size.linesChanged', op: 'lte', value: 50 });
    await cond(1);
    await user.click(screen.getByRole('button', { name: 'Actions for Condition 1' }));
    const item = await screen.findByRole('menuitem', { name: /Remove \(a criterion needs at least one condition\)/ });
    expect(item).toHaveAttribute('aria-disabled', 'true');
  });

  it('wraps a condition in not, and takes it out again', async () => {
    const user = userEvent.setup();
    const api = mount({ all: [{ fact: 'size.linesChanged', op: 'lte', value: 50 }, { fact: 'reviewers.viewerRequested', op: 'eq', value: true }] });
    await cond(1);
    await pick(user, 'Actions for Condition 2', 'Wrap in not');
    expect(screen.getByRole('list', { name: 'Group 2: not this' })).toBeInTheDocument();
    expect(await saved(api, user)).toMatchObject({ when: { all: [expect.anything(), { not: { fact: 'reviewers.viewerRequested' } }] } });
    await pick(user, 'Actions for Group 2', 'Take it out of the group');
    expect(screen.queryByRole('list', { name: /not this/ })).not.toBeInTheDocument();
  });

  it('adds a condition to a lone condition by grouping it', async () => {
    const user = userEvent.setup();
    const api = mount({ fact: 'size.linesChanged', op: 'lte', value: 50 });
    await cond(1);
    await user.click(screen.getByRole('button', { name: 'Add a condition' }));
    expect(await cond(2)).toBeInTheDocument();
    expect(await saved(api, user)).toMatchObject({ when: { all: [{ fact: 'size.linesChanged' }, { fact: 'platform' }] } });
  });

  it('stops at the depth limit and says why in the item and the button', async () => {
    const user = userEvent.setup();
    let deep: unknown = { all: [{ fact: 'size.linesChanged', op: 'lte', value: 50 }] };
    for (let i = 0; i < 6; i++) deep = { all: [deep] };
    mount(deep); // all > all > ... > all > leaf: 7 groups + leaf = 8 deep
    await cond(1);
    await user.click(screen.getByRole('button', { name: 'Actions for Condition 1' }));
    const item = await screen.findByRole('menuitem', { name: /Wrap in not \(Conditions can nest 8 deep at most\.\)/ });
    expect(item).toHaveAttribute('aria-disabled', 'true');
  });

  it('shows a group a person cannot edit, read only, when the criterion is a platform view', async () => {
    const api = fakeCriteriaApi();
    render(<Editor api={api} id="view.all-open" floors={FLOORS} onClose={() => undefined} />);
    // not in the fixture: not found; use the locked GitHub view instead
    await screen.findByRole('alert');
    render(<Editor api={api} id="view.github" floors={FLOORS} onClose={() => undefined} />);
    await screen.findByRole('heading', { name: 'View GitHub' });
    expect(screen.queryByRole('button', { name: /Actions for/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add a condition' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add parameter' })).not.toBeInTheDocument();
  });
});

describe('parameters', () => {
  it('says there are none, and adds one with a name and a type', async () => {
    const user = userEvent.setup();
    const api = mount();
    expect(await screen.findByText('This criterion has no parameters.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('New parameter name'), 'cap');
    await user.click(screen.getByRole('button', { name: 'Add parameter' }));
    const cap = within(await screen.findByRole('group', { name: 'Parameter cap' }));
    // a number's default is blank, never 0: Save waits for it
    expect(cap.getByLabelText('Default')).toHaveValue('');
    expect(save()).toHaveAttribute('aria-disabled', 'true');
    await user.type(cap.getByLabelText('Default'), '80');
    expect((await saved(api, user))?.params).toEqual({ cap: { type: 'integer', default: 80 } });
  });

  it('refuses a name that is taken or not a name', async () => {
    const user = userEvent.setup();
    mount(undefined, { params: { cap: { type: 'integer', default: 5 } } });
    await user.type(await screen.findByLabelText('New parameter name'), 'cap');
    expect(screen.getByText('There is a parameter with that name already.')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('New parameter name'));
    await user.type(screen.getByLabelText('New parameter name'), 'two words');
    expect(screen.getByText(/Use letters and digits/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add parameter' }));
    expect(screen.queryByRole('group', { name: 'Parameter two words' })).not.toBeInTheDocument();
  });

  it('lets a condition read a parameter of a fitting type, and shows the default beside it', async () => {
    const user = userEvent.setup();
    const api = mount(undefined, { params: { cap: { type: 'integer', default: 50, min: 1 }, paths: { type: 'string[]', default: ['docs/**'] } } });
    const first = within(await cond(1));
    const from = first.getByLabelText('Value from');
    // only a whole number or a number fits a number value; the list of text does not
    expect(within(from).getAllByRole('option').map((o) => o.textContent)).toEqual(['A fixed value', 'Parameter cap']);
    await user.selectOptions(from, 'cap');
    expect(first.getByText('cap', { selector: 'code' })).toBeInTheDocument();
    expect(first.queryByLabelText('Number (lines)')).not.toBeInTheDocument();
    expect(await saved(api, user)).toMatchObject({ when: { all: [{ fact: 'size.linesChanged', op: 'lte', value: { param: 'cap' } }, expect.anything(), expect.anything()] } });
    // and back to a fixed value
    await user.selectOptions(first.getByLabelText('Value from'), '');
    expect(first.getByLabelText('Number (lines)')).toHaveValue('');
  });

  it('reads a duration from a parameter, keeping its unit', async () => {
    const user = userEvent.setup();
    const api = mount({ fact: 'wait.onViewer', op: 'gte', value: { duration: 2, unit: 'businessDays' } }, { params: { days: { type: 'integer', default: 3 } } });
    const first = within(await cond(1));
    await user.selectOptions(first.getByLabelText('Value from'), 'days');
    expect(first.getByLabelText('Unit')).toHaveValue('businessDays');
    expect((await saved(api, user))?.when).toEqual({ fact: 'wait.onViewer', op: 'gte', value: { duration: { param: 'days' }, unit: 'businessDays' } });
  });

  it('will not remove a parameter a condition uses, and names the condition', async () => {
    const user = userEvent.setup();
    const api = mount({ fact: 'size.linesChanged', op: 'lte', value: { param: 'cap' } }, { params: { cap: { type: 'integer', default: 50 }, spare: { type: 'integer', default: 1 } } });
    await cond(1);
    const used = screen.getByRole('button', { name: 'Remove parameter cap' });
    expect(used).toHaveAttribute('aria-disabled', 'true');
    expect(used).toHaveAccessibleDescription(/Used by Condition 1\. Take it out of the condition first\./);
    await user.click(screen.getByRole('button', { name: 'Remove parameter spare' }));
    expect(screen.queryByRole('group', { name: 'Parameter spare' })).not.toBeInTheDocument();
    expect((await saved(api, user))?.params).toEqual({ cap: { type: 'integer', default: 50 } });
  });

  it('edits a default and the limits, and drops a limit when it is cleared', async () => {
    const user = userEvent.setup();
    const api = mount(undefined, { params: { cap: { type: 'integer', default: 50, min: 1, max: 99 } } });
    const cap = within(await screen.findByRole('group', { name: 'Parameter cap' }));
    await user.clear(cap.getByLabelText('Default'));
    await user.type(cap.getByLabelText('Default'), '60');
    await user.clear(cap.getByLabelText('Highest allowed (optional)'));
    expect((await saved(api, user))?.params).toEqual({ cap: { type: 'integer', default: 60, min: 1 } });
  });

  it('shows a refusal about a parameter under it', async () => {
    const user = userEvent.setup();
    mount(undefined, { params: { cap: { type: 'integer', default: 50, max: 99 } } }, { refuse: () => [{ criterionId: SMALL, path: 'params.cap.default', message: 'is above max 99' }] });
    const cap = within(await screen.findByRole('group', { name: 'Parameter cap' }));
    await user.type(cap.getByLabelText('Default'), '0');
    await user.click(save());
    expect(await cap.findByText('is above max 99')).toBeInTheDocument();
  });
});
