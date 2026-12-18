// @vitest-environment jsdom
import './test-setup.js';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Editor } from './Editor.js';
import { FLOORS, fakeCriteriaApi } from './criteria-fixtures.js';

// F17 T021 (AC-F17-1.3): the history in the editor. A restore becomes the newest version and the form shows it. Fictional data.

const SMALL = 'view.custom.small-docs';
const mount = (id = SMALL) => {
  const api = fakeCriteriaApi({ latest: { [SMALL]: 4 } });
  render(<Editor api={api} id={id} floors={FLOORS} onClose={() => undefined} previewWait={5} />);
  return api;
};

describe('the history in the editor', () => {
  it('restoring an old version puts it in the form as the newest version', async () => {
    const user = userEvent.setup();
    const api = mount();
    const first = within(await screen.findByRole('group', { name: 'Condition 1' }));
    expect(first.getByLabelText('Number (lines)')).toHaveValue('50');
    await user.click(screen.getByRole('button', { name: 'Show history' }));
    await user.click(await screen.findByRole('button', { name: 'Restore version 1' }));
    expect(await screen.findByText(/Restored version 1 as version 5/)).toBeInTheDocument();
    expect(api.restores[0]).toMatchObject({ toVersion: 1, fromVersion: 4 });
    expect(await screen.findByText(/version 5$/)).toBeInTheDocument();
    expect(within(await screen.findByRole('group', { name: 'Condition 1' })).getByLabelText('Number (lines)')).toHaveValue('10');
    // and the next save starts from the restored version
    await user.type(screen.getByRole('textbox', { name: /^Name$/ }), ' again');
    await user.click(screen.getByRole('button', { name: 'Save as next version' }));
    expect(await screen.findByText(/Saved as version 6/)).toBeInTheDocument();
    expect(api.saves.at(-1)?.fromVersion).toBe(5);
  });

  it('a save made in the editor appears at the top of the history without closing it', async () => {
    const user = userEvent.setup();
    mount();
    await user.click(await screen.findByRole('button', { name: 'Show history' }));
    await screen.findByRole('button', { name: 'Restore version 2' });
    await user.type(screen.getByRole('textbox', { name: /^Name$/ }), ' v2');
    await user.click(screen.getByRole('button', { name: 'Save as next version' }));
    expect(await screen.findByRole('group', { name: /^Version 5, saved, you, / }, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Restore version 4' })).toBeInTheDocument();
  });

  it('is not offered on a platform view', async () => {
    mount('view.github');
    await screen.findByRole('heading', { name: 'View GitHub' });
    expect(screen.queryByRole('button', { name: 'Show history' })).not.toBeInTheDocument();
  });
});
