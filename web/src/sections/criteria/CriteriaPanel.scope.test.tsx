// @vitest-environment jsdom
import './test-setup.js';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { CriteriaPanel } from './CriteriaPanel.js';
import { OVERRIDE_SCOPES, fakeCriteriaApi } from './criteria-fixtures.js';
import { scopeFromAddress, scopeToAddress, type Scope } from './scope.js';

// F17 T022 (AC-F17-1.2): the panel says which scopes override each criterion and how many, opens a scope, offers the override and its reset.

const REPO: Scope = { level: 'repo', key: 'gh:github.com/acme/api' };
const row = (name: string) => screen.findByRole('listitem', { name });

describe('which scopes override', () => {
  it('@AC-F17-1.2 each criterion says how many scopes override it and names them', async () => {
    render(<CriteriaPanel api={fakeCriteriaApi({ overrideScopes: OVERRIDE_SCOPES })} />);
    const urgent = within(await row('Review waiting past p75'));
    expect(urgent.getByText('Overridden at 1 scope')).toBeInTheDocument();
    expect(urgent.getByRole('button', { name: 'Show Repo gh:github.com/acme/api' })).toBeInTheDocument();
    expect(within(await row('Waiting on me')).queryByText(/Overridden at/)).toBeNull();
  });

  it('@AC-F17-1.2 lists the scopes that hold an override with their counts, and opens one', async () => {
    const user = userEvent.setup();
    const asked = vi.fn();
    const api = fakeCriteriaApi({ overrideScopes: OVERRIDE_SCOPES });
    render(<CriteriaPanel api={api} onScope={asked} />);
    const bar = within(await screen.findByRole('region', { name: 'Scope' }));
    await user.click(bar.getByRole('button', { name: 'Repo gh:github.com/acme/api, 1 override' }));
    expect(asked).toHaveBeenCalledWith(REPO);
    expect(await screen.findByText('Repo gh:github.com/acme/api')).toBeInTheDocument();
    expect(api.asked.at(-1)).toEqual({ level: 'repo', key: 'gh:github.com/acme/api' });
  });

  it('@AC-F17-1.2 any other scope can be opened by its level and key', async () => {
    const user = userEvent.setup();
    const api = fakeCriteriaApi();
    render(<CriteriaPanel api={api} />);
    const bar = within(await screen.findByRole('region', { name: 'Scope' }));
    await user.selectOptions(bar.getByLabelText('Level'), 'org');
    await user.type(bar.getByLabelText(/^Key/), 'gh:github.com/acme');
    await user.click(bar.getByRole('button', { name: 'Show scope' }));
    await waitFor(() => expect(api.asked.at(-1)).toEqual({ level: 'org', key: 'gh:github.com/acme' }));
  });
});

describe('the list at a scope', () => {
  it('@AC-F17-1.2 says how many overrides the scope holds, offers Override, and says what only Global changes', async () => {
    render(<CriteriaPanel api={fakeCriteriaApi({ overrideScopes: OVERRIDE_SCOPES, overrideCount: 1 })} scope={REPO} />);
    expect(await screen.findByText(/has 1 override of its own/)).toBeInTheDocument();
    expect(screen.getByText(/not its conditions/)).toBeInTheDocument();
    expect(within(await row('Waiting on me')).getByRole('button', { name: 'Override Waiting on me' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit Waiting on me' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Show Global' })).toBeInTheDocument();
  });

  it('@AC-F17-1.2 the criterion overridden here says so and offers Edit override and Reset', async () => {
    render(<CriteriaPanel api={fakeCriteriaApi({ overrideScopes: OVERRIDE_SCOPES })} scope={REPO} />);
    const urgent = within(await row('Review waiting past p75'));
    expect(urgent.getByText('Overridden here')).toBeInTheDocument();
    expect(urgent.getByRole('button', { name: 'Edit override of Review waiting past p75' })).toBeInTheDocument();
    expect(urgent.getByRole('button', { name: 'Reset Review waiting past p75 here' })).toBeInTheDocument();
    expect(within(await row('Waiting on me')).queryByRole('button', { name: /^Reset / })).toBeNull();
  });

  it('@AC-F17-1.2 a platform view can be read at a scope but not overridden, and says why', async () => {
    render(<CriteriaPanel api={fakeCriteriaApi()} scope={REPO} />);
    const github = within(await row('GitHub'));
    expect(github.getByRole('button', { name: 'Override GitHub' })).toHaveAttribute('aria-disabled', 'true');
    expect(github.getByRole('button', { name: 'View GitHub' })).toBeEnabled();
  });

  it('@AC-F17-1.2 Reset asks first, then resets at that scope and reads the list again', async () => {
    const user = userEvent.setup();
    const api = fakeCriteriaApi({ overrideScopes: OVERRIDE_SCOPES });
    render(<CriteriaPanel api={api} scope={REPO} />);
    await user.click(await screen.findByRole('button', { name: 'Reset Review waiting past p75 here' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reset the override' });
    expect(api.resets).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Reset override' }));
    expect(await screen.findByText(/^Reset: Review waiting past p75 at Repo gh:github.com\/acme\/api follows the scope above it again\./)).toBeInTheDocument();
    expect(api.resets[0]).toEqual({ criterionId: 'urgency.stale-review', scope: REPO });
    await waitFor(() => expect(within(screen.getByRole('listitem', { name: 'Review waiting past p75' })).queryByText('Overridden here')).toBeNull());
  });

  it('@AC-F17-1.2 opening an override opens the editor at the scope', async () => {
    const user = userEvent.setup();
    const opened = vi.fn();
    render(<CriteriaPanel api={fakeCriteriaApi()} scope={REPO} onCrit={opened} />);
    await user.click(await screen.findByRole('button', { name: 'Edit override of Review waiting past p75' }));
    expect(opened).toHaveBeenCalledWith('urgency.stale-review');
    expect(await screen.findByRole('heading', { name: /Override\s+Review waiting past p75\s*at Repo gh:github.com\/acme\/api/ })).toBeInTheDocument();
  });
});

describe('the scope in the address', () => {
  it('reads and writes `global` and `<level>:<key>`, and reads anything else as Global', () => {
    expect(scopeToAddress(REPO)).toBe('repo:gh:github.com/acme/api');
    expect(scopeFromAddress('repo:gh:github.com/acme/api')).toEqual(REPO);
    expect(scopeFromAddress('org:gh:github.com/acme')).toEqual({ level: 'org', key: 'gh:github.com/acme' });
    for (const bad of [undefined, '', 'global', 'repo:', 'team:x', 'nonsense', 'global:x']) expect(scopeFromAddress(bad)).toEqual({ level: 'global', key: 'global' });
    expect(scopeToAddress({ level: 'global', key: 'global' })).toBe('global');
  });
});
