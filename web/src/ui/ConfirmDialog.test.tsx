// @vitest-environment jsdom
import './test-setup.js';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ConfirmDialog } from './ConfirmDialog.js';

function Harness({ onConfirm = () => undefined, tone }: { onConfirm?: () => void; tone?: 'primary' | 'danger' }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Approve this PR</button>
      <button>Other control</button>
      <ConfirmDialog
        open={open}
        title="Approve billing-api#412?"
        confirmLabel="Approve pull request"
        {...(tone === undefined ? {} : { tone })}
        onConfirm={() => {
          onConfirm();
          setOpen(false);
        }}
        onCancel={() => setOpen(false)}
      >
        You have viewed all 6 files. Your approval is posted to the platform under your account.
      </ConfirmDialog>
    </>
  );
}

const open = async () => {
  const opener = screen.getByRole('button', { name: 'Approve this PR' });
  opener.focus();
  await userEvent.click(opener);
  return opener;
};

describe('ConfirmDialog', () => {
  it('renders nothing while closed and a named modal dialog with the message when open (AC-F18-2.2)', async () => {
    render(<Harness />);
    expect(screen.queryByRole('dialog')).toBeNull();
    await open();
    const dialog = screen.getByRole('dialog', { name: 'Approve billing-api#412?' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.textContent).toContain('You have viewed all 6 files.');
  });

  it('puts focus on the action-named primary button, and Cancel is the other choice', async () => {
    render(<Harness />);
    await open();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Approve pull request' }));
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
  });

  it('keeps Tab inside the dialog, both ways', async () => {
    render(<Harness />);
    await open();
    const dialog = screen.getByRole('dialog');
    for (let i = 0; i < 6; i += 1) {
      await userEvent.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
    for (let i = 0; i < 6; i += 1) {
      await userEvent.tab({ shift: true });
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
  });

  it('cancels on Esc, on Cancel, on Close and on the dimmed area, and gives focus back to the opener', async () => {
    const onConfirm = vi.fn();
    render(<Harness onConfirm={onConfirm} />);
    let opener = await open();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);

    opener = await open();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);

    await open();
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();

    await open();
    await userEvent.click(document.querySelector('.sheet-scrim') as HTMLElement);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('Enter on a focused Cancel cancels and never confirms', async () => {
    const onConfirm = vi.fn();
    render(<Harness onConfirm={onConfirm} />);
    const opener = await open();
    screen.getByRole('button', { name: 'Cancel' }).focus();
    await userEvent.keyboard('{Enter}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(opener);
  });

  it('confirms once on Enter or a click on the primary, and not before', async () => {
    const onConfirm = vi.fn();
    render(<Harness onConfirm={onConfirm} />);
    await open();
    expect(onConfirm).not.toHaveBeenCalled();
    await userEvent.keyboard('{Enter}');
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'Approve pull request' }));
    expect(onConfirm).toHaveBeenCalledTimes(2);
  });

  it('shows a request in progress: the primary keeps its label and ignores clicks, Cancel still works', async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmDialog open title="Delete the snooze rule?" confirmLabel="Delete rule" tone="danger" busy onConfirm={onConfirm} onCancel={onCancel}>
        This removes the rule on this machine.
      </ConfirmDialog>,
    );
    const confirm = screen.getByRole('button', { name: 'Delete rule' });
    expect(confirm.getAttribute('aria-busy')).toBe('true');
    await userEvent.click(confirm);
    expect(onConfirm).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('uses the danger style for a destructive action', async () => {
    render(<Harness tone="danger" />);
    await open();
    expect(screen.getByRole('button', { name: 'Approve pull request' }).className).toContain('ui-btn--danger');
  });
});
