// @vitest-environment jsdom
import './test-setup.js';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { LayoutModeContext, type LayoutMode } from './layout-mode.js';
import { Sheet } from './Sheet.js';

function Harness({ mode = 'wide', dismissOnScrim = true, usePrimary = false }: { mode?: LayoutMode; dismissOnScrim?: boolean; usePrimary?: boolean }) {
  const [open, setOpen] = useState(false);
  const primary = useRef<HTMLButtonElement>(null);
  return (
    <LayoutModeContext.Provider value={mode}>
      <button onClick={() => setOpen(true)}>Open sheet</button>
      <button>Other control</button>
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title="Assign reviewer"
        dismissOnScrim={dismissOnScrim}
        {...(usePrimary ? { initialFocus: primary } : {})}
        footer={
          <>
            <button>Cancel</button>
            <button ref={primary}>Assign</button>
          </>
        }
      >
        <button>First action</button>
        <button>Second action</button>
      </Sheet>
    </LayoutModeContext.Provider>
  );
}

const open = async () => {
  const opener = screen.getByRole('button', { name: 'Open sheet' });
  opener.focus();
  await userEvent.click(opener);
  return opener;
};

describe('Sheet', () => {
  it('renders nothing while closed', () => {
    render(<Harness />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('is a modal dialog named by its title', async () => {
    render(<Harness />);
    await open();
    const dialog = screen.getByRole('dialog', { name: 'Assign reviewer' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
  });

  it('moves focus to the first control in the body', async () => {
    render(<Harness />);
    await open();
    expect(screen.getByRole('button', { name: 'First action' })).toHaveFocus();
  });

  it('focuses the element named by initialFocus', async () => {
    render(<Harness usePrimary />);
    await open();
    expect(screen.getByRole('button', { name: 'Assign' })).toHaveFocus();
  });

  it('keeps Tab and Shift+Tab inside the sheet', async () => {
    render(<Harness />);
    await open();
    // Controls inside: Close, First action, Second action, Cancel, Assign.
    const inside = ['First action', 'Second action', 'Cancel', 'Assign', 'Close'];
    for (const name of inside.slice(1)) {
      await userEvent.tab();
      expect(screen.getByRole('button', { name })).toHaveFocus();
    }
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'First action' }).closest('[role="dialog"]')).toContainElement(document.activeElement as HTMLElement);
    expect(screen.getByRole('button', { name: 'Other control' })).not.toHaveFocus();
    await userEvent.tab({ shift: true });
    await userEvent.tab({ shift: true });
    expect(document.activeElement).not.toBe(screen.getByRole('button', { name: 'Open sheet' }));
    expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement);
  });

  it('wraps Shift+Tab from the first control to the last', async () => {
    render(<Harness />);
    await open();
    screen.getByRole('button', { name: 'Close' }).focus();
    await userEvent.tab({ shift: true });
    expect(screen.getByRole('button', { name: 'Assign' })).toHaveFocus();
  });

  it('pulls focus back when something outside takes it', async () => {
    render(<Harness />);
    await open();
    screen.getByRole('button', { name: 'Other control' }).focus();
    expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement);
  });

  it('closes on Esc and returns focus to the opener', async () => {
    render(<Harness />);
    const opener = await open();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(opener).toHaveFocus();
  });

  it('closes from its Close button and returns focus', async () => {
    render(<Harness />);
    const opener = await open();
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(opener).toHaveFocus();
  });

  it('closes when the dimmed area is clicked, unless told not to', async () => {
    const a = render(<Harness />);
    await open();
    fireEvent.click(document.querySelector('.sheet-scrim') as HTMLElement);
    expect(screen.queryByRole('dialog')).toBeNull();
    a.unmount();
    render(<Harness dismissOnScrim={false} />);
    await open();
    fireEvent.click(document.querySelector('.sheet-scrim') as HTMLElement);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('is a bottom sheet on phones and a side panel elsewhere', async () => {
    const a = render(<Harness mode="narrow" />);
    await open();
    expect(document.querySelector('.sheet-root')).toHaveAttribute('data-mode', 'narrow');
    a.unmount();
    render(<Harness mode="medium" />);
    await open();
    expect(document.querySelector('.sheet-root')).toHaveAttribute('data-mode', 'medium');
  });

  it('locks page scroll while open and releases it on close', async () => {
    render(<Harness />);
    await open();
    expect(document.documentElement).toHaveClass('ui-scroll-locked');
    await userEvent.keyboard('{Escape}');
    expect(document.documentElement).not.toHaveClass('ui-scroll-locked');
  });

  it('calls the latest onClose', async () => {
    const onClose = vi.fn();
    const { rerender } = render(<Sheet open onClose={() => undefined} title="T">body</Sheet>);
    rerender(<Sheet open onClose={onClose} title="T">body</Sheet>);
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
