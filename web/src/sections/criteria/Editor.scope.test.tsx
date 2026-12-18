// @vitest-environment jsdom
import './test-setup.js';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Editor } from './Editor.js';
import { FLOORS, fakeCriteriaApi } from './criteria-fixtures.js';
import type { Scope } from './scope.js';

// F17 T022 (AC-F17-1.2): the editor at a scope below Global changes only whether a criterion is on and its parameters' values, saves
// that as the scope's override, and can reset it. Fictional data.

const URGENT = 'urgency.stale-review';
const REPO: Scope = { level: 'repo', key: 'gh:github.com/acme/api' };
const OTHER: Scope = { level: 'repo', key: 'gh:github.com/acme/web' };

const mount = (scope: Scope, opts: Parameters<typeof fakeCriteriaApi>[0] = {}, id = URGENT) => {
  const api = fakeCriteriaApi({ latest: { [URGENT]: 2 }, ...opts });
  render(<Editor api={api} id={id} scope={scope} floors={FLOORS} onClose={() => undefined} previewWait={5} />);
  return api;
};

describe('an override at a scope', () => {
  it('@AC-F17-1.2 names the scope, says the override is here, and leaves only the on switch and the parameters\' values to change', async () => {
    mount(REPO);
    expect(await screen.findByRole('heading', { name: /Override\s+Review waiting past p75\s*at Repo gh:github.com\/acme\/api/ })).toBeInTheDocument();
    expect(screen.getByText('Overridden here')).toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toBeDisabled();
    expect(screen.getByLabelText('Description')).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: /On/ })).toBeEnabled();
    const days = within(screen.getByRole('group', { name: 'Parameter days' }));
    expect(days.getByLabelText('Default')).toBeEnabled();
    expect(days.getByLabelText('Lowest allowed (optional)')).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Remove parameter/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add parameter' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Add a condition/ })).toBeNull();
  });

  it('@AC-F17-1.2 asks the service for this scope, and saves the override at it, starting from the scope\'s own version', async () => {
    const user = userEvent.setup();
    const api = mount(REPO);
    const days = within(await screen.findByRole('group', { name: 'Parameter days' })).getByLabelText('Default');
    await user.clear(days);
    await user.type(days, '5');
    await user.click(screen.getByRole('button', { name: 'Save override as next version' }));
    expect(await screen.findByText(/Saved as version 3 of the override\. PRs from Repo gh:github.com\/acme\/api use it now/)).toBeInTheDocument();
    expect(api.saves[0]).toMatchObject({ scope: REPO, fromVersion: 2 });
    expect(api.saves[0]?.criterion.params?.['days']).toMatchObject({ default: 5 });
  });

  it('@AC-F17-1.2 after the first save at a scope the note says it is overridden here and Reset is offered', async () => {
    const user = userEvent.setup();
    mount(OTHER);
    await screen.findByText('Not overridden here');
    await user.click(screen.getByRole('checkbox', { name: /On/ }));
    await user.click(screen.getByRole('button', { name: 'Save override as next version' }));
    expect(await screen.findByText('Overridden here')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Reset to / })).not.toHaveAttribute('aria-disabled', 'true');
  });

  it('@AC-F17-1.2 turning it off here is a save of its own', async () => {
    const user = userEvent.setup();
    const api = mount(REPO);
    await user.click(await screen.findByRole('checkbox', { name: /On/ }));
    await user.click(screen.getByRole('button', { name: 'Save override as next version' }));
    await screen.findByText(/Saved as version 3 of the override/);
    expect(api.saves[0]?.criterion.enabled).toBe(false);
  });

  it('@AC-F17-1.2 a scope with no override of its own says it reads the one above, and has nothing to reset', async () => {
    const api = mount(OTHER);
    await screen.findByRole('heading', { name: /^Override /i });
    expect(api.saves).toHaveLength(0);
    const reset = screen.getByRole('button', { name: /^Reset to / });
    expect(reset).toHaveAttribute('aria-disabled', 'true');
  });

  it('@AC-F17-1.2 reset asks first, then takes the override away and reads the criterion from the scope above', async () => {
    const user = userEvent.setup();
    const api = mount(REPO);
    await user.click(await screen.findByRole('button', { name: /^Reset to / }));
    const dialog = await screen.findByRole('dialog', { name: 'Reset the override' });
    expect(api.resets).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Reset override' }));
    expect(await screen.findByText(/^Reset: Repo gh:github.com\/acme\/api follows the built-in version again\./)).toBeInTheDocument();
    expect(api.resets[0]).toEqual({ criterionId: URGENT, scope: REPO });
    expect(await screen.findByText('Not overridden here')).toBeInTheDocument();
  });

  it('@AC-F17-1.2 says why a reset was refused and changes nothing', async () => {
    const user = userEvent.setup();
    mount(REPO, { refuseReset: 'The override is already gone.' });
    await user.click(await screen.findByRole('button', { name: /^Reset to / }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Reset the override' })).getByRole('button', { name: 'Reset override' }));
    expect(await screen.findByText('The override is already gone.')).toBeInTheDocument();
    expect(screen.getByText('Overridden here')).toBeInTheDocument();
  });

  it('@AC-F17-1.2 the preview is asked for this scope', async () => {
    const user = userEvent.setup();
    const api = mount(REPO);
    await user.click(await screen.findByRole('checkbox', { name: /On/ }));
    await screen.findByRole('region', { name: 'Preview' });
    await screen.findByText(/Would|Matches|matches/i, undefined, { timeout: 3000 }).catch(() => undefined);
    expect(api.previews.at(-1)?.scope).toEqual(REPO);
  });

  it('@AC-F17-1.2 at Global nothing of this shows: the whole criterion is editable and there is no reset', async () => {
    mount({ level: 'global', key: 'global' });
    expect(await screen.findByRole('heading', { name: 'Edit Review waiting past p75' })).toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toBeEnabled();
    expect(screen.queryByRole('button', { name: /^Reset to / })).toBeNull();
    expect(screen.getByRole('button', { name: 'Save as next version' })).toBeInTheDocument();
  });
});
