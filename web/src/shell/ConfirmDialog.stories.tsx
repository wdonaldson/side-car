import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect, userEvent, within } from 'storybook/test';
import { ConfirmDialog } from './ConfirmDialog.js';

function Demo({ tone = 'primary', busy = false, confirmLabel, title, message }: { tone?: 'primary' | 'danger'; busy?: boolean; confirmLabel: string; title: string; message: string }) {
  const [open, setOpen] = useState(true);
  const [done, setDone] = useState('');
  return (
    <div style={{ padding: 'var(--space-3)' }}>
      <button type="button" className="ui-btn" onClick={() => setOpen(true)}>
        Open confirmation
      </button>
      <p>{done === '' ? 'Nothing confirmed.' : done}</p>
      <ConfirmDialog
        open={open}
        title={title}
        confirmLabel={confirmLabel}
        tone={tone}
        busy={busy}
        onConfirm={() => {
          setDone('Confirmed.');
          setOpen(false);
        }}
        onCancel={() => {
          setDone('Cancelled.');
          setOpen(false);
        }}
      >
        {message}
      </ConfirmDialog>
    </div>
  );
}

const meta = {
  title: 'Shell/ConfirmDialog',
  component: ConfirmDialog,
  parameters: {
    docs: {
      description: {
        component: 'The one confirmation dialog. Focus starts on the action-named primary button, Tab stays inside, Esc and Cancel cancel, focus returns to the opener.',
      },
    },
  },
  args: { open: true, title: 'Approve billing-api#412?', confirmLabel: 'Approve pull request', onConfirm: () => undefined, onCancel: () => undefined, children: null },
} satisfies Meta<typeof ConfirmDialog>;
export default meta;
type Story = StoryObj<typeof meta>;

const approve = { title: 'Approve billing-api#412?', confirmLabel: 'Approve pull request', message: 'You have viewed all 6 files. Your approval is posted to the platform under your account.' };

export const Approve: Story = {
  render: () => <Demo {...approve} />,
  play: async () => {
    const dialog = await within(document.body).findByRole('dialog', { name: approve.title });
    await expect(within(dialog).getByRole('button', { name: approve.confirmLabel })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await expect(within(document.body).queryByRole('dialog')).toBeNull();
  },
};

export const CancelWithKeyboard: Story = {
  render: () => <Demo {...approve} />,
  play: async () => {
    const dialog = await within(document.body).findByRole('dialog', { name: approve.title });
    within(dialog).getByRole('button', { name: 'Cancel' }).focus();
    await userEvent.keyboard('{Enter}');
    await expect(within(document.body).queryByRole('dialog')).toBeNull();
    await expect(within(document.body).getByText('Cancelled.')).toBeVisible();
  },
};

export const Destructive: Story = {
  render: () => <Demo tone="danger" title="Delete the Docs snooze rule?" confirmLabel="Delete snooze rule" message="The rule is removed on this machine. PRs it snoozed come back to the queue." />,
};

export const InProgress: Story = {
  render: () => <Demo {...approve} busy />,
  play: async () => {
    const dialog = await within(document.body).findByRole('dialog', { name: approve.title });
    await expect(within(dialog).getByRole('button', { name: approve.confirmLabel })).toHaveAttribute('aria-busy', 'true');
  },
};
