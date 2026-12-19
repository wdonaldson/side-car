// @vitest-environment jsdom
import './test-setup.js';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Editor } from './Editor.js';
import { FLOORS, fakeCriteriaApi } from './criteria-fixtures.js';

// F17 T026 (AC-F17-2.2): the preview beside the form follows the conditions as they change, before anything is saved. Fictional data.

const SMALL = 'view.custom.small-docs';
const mount = (api = fakeCriteriaApi({ latest: { [SMALL]: 4 } }), id = SMALL) => {
  render(<Editor api={api} id={id} floors={FLOORS} onClose={() => undefined} previewWait={5} />);
  return api;
};
const cond = (n: number) => screen.findByRole('group', { name: `Condition ${n}` });

describe('the preview in the editor', () => {
  it('is beside the form and asks nothing until a condition changes', async () => {
    const api = mount();
    await cond(1);
    const preview = screen.getByRole('region', { name: 'Preview' });
    expect(within(preview).getByText('Change a condition to see who would join or leave.')).toBeInTheDocument();
    expect(api.previews).toHaveLength(0);
  });

  it('judges the draft as it is edited, with the condition the person wrote, and shows who would join and leave', async () => {
    const user = userEvent.setup();
    const api = mount();
    const first = within(await cond(1));
    await user.clear(first.getByLabelText('Number (lines)'));
    await user.type(first.getByLabelText('Number (lines)'), '80');
    expect(await screen.findByText(/Matches 6 of 14 PRs/)).toBeInTheDocument();
    const last = api.previews.at(-1)?.criterion;
    expect(last?.id).toBe(SMALL);
    expect(JSON.stringify(last?.when)).toContain('"value":80');
    expect(screen.getByRole('region', { name: 'Would join' })).toBeInTheDocument();
    // nothing was saved
    expect(api.saves).toHaveLength(0);
  });

  it('does not ask while a value is blank, and says to fill it in', async () => {
    const user = userEvent.setup();
    const api = mount();
    const first = within(await cond(1));
    await user.clear(first.getByLabelText('Number (lines)'));
    expect(await screen.findByText('Fill in every value to see the preview.')).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 60));
    expect(api.previews).toHaveLength(0);
  });

  it('a rename does not ask again: who matches does not depend on the name', async () => {
    const user = userEvent.setup();
    const api = mount();
    const first = within(await cond(1));
    await user.clear(first.getByLabelText('Number (lines)'));
    await user.type(first.getByLabelText('Number (lines)'), '60');
    await screen.findByText(/Matches 6 of 14/);
    const asked = api.previews.length;
    await user.type(screen.getByRole('textbox', { name: /^Name$/ }), ' again');
    await new Promise((r) => setTimeout(r, 60));
    expect(api.previews).toHaveLength(asked);
  });

  it('shows the refusal of a draft that does not validate in the preview as well as on save', async () => {
    const user = userEvent.setup();
    const api = fakeCriteriaApi({ latest: { [SMALL]: 4 }, preview: () => ({ ok: false, reason: 'invalid', issues: [{ criterionId: SMALL, path: 'when', message: 'a custom view may not use the fact "ai.state"' }] }) });
    mount(api);
    const first = within(await cond(1));
    await user.clear(first.getByLabelText('Number (lines)'));
    await user.type(first.getByLabelText('Number (lines)'), '70');
    expect(await screen.findByText('The preview waits until the criterion is valid.')).toBeInTheDocument();
  });

  it('is not offered on a platform view, which cannot change', async () => {
    mount(undefined, 'view.github');
    await screen.findByRole('heading', { name: 'View GitHub' });
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Preview' })).not.toBeInTheDocument());
  });
});
