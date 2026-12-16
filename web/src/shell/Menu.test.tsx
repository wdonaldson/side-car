// @vitest-environment jsdom
import './test-setup.js';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Button } from './Button.js';
import { LayoutModeContext, type LayoutMode } from './layout-mode.js';
import { Menu, type MenuItem } from './Menu.js';

const items = (onSelect: () => void): MenuItem[] => [
  { id: 'snooze', label: 'Snooze until tomorrow', icon: 'stale', onSelect },
  { id: 'assign', label: 'Assign owner', onSelect },
  { id: 'later', label: 'Not available yet', disabled: true, onSelect },
  { id: 'drop', label: 'Remove from queue', danger: true, onSelect },
];

const Demo = ({ mode, onSelect = () => undefined }: { mode: LayoutMode; onSelect?: () => void }) => (
  <LayoutModeContext.Provider value={mode}>
    <Menu label="PR actions" items={items(onSelect)} trigger={(p) => <Button {...p}>Actions</Button>} />
  </LayoutModeContext.Provider>
);

describe('Menu on tablet and desktop', () => {
  it('opens a menu with its items and focuses the first', async () => {
    render(<Demo mode="wide" />);
    await userEvent.click(screen.getByRole('button', { name: 'Actions' }));
    expect(screen.getByRole('menu', { name: 'PR actions' })).toBeInTheDocument();
    expect(screen.getAllByRole('menuitem')).toHaveLength(4);
    expect(screen.getByRole('menuitem', { name: 'Snooze until tomorrow' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Actions' })).toHaveAttribute('aria-haspopup', 'menu');
  });

  it('moves with the arrow keys, wrapping, and Home and End', async () => {
    render(<Demo mode="wide" />);
    await userEvent.click(screen.getByRole('button', { name: 'Actions' }));
    await userEvent.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Assign owner' })).toHaveFocus();
    await userEvent.keyboard('{End}');
    expect(screen.getByRole('menuitem', { name: 'Remove from queue' })).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Snooze until tomorrow' })).toHaveFocus();
    await userEvent.keyboard('{ArrowUp}');
    expect(screen.getByRole('menuitem', { name: 'Remove from queue' })).toHaveFocus();
    await userEvent.keyboard('{Home}');
    expect(screen.getByRole('menuitem', { name: 'Snooze until tomorrow' })).toHaveFocus();
  });

  it('chooses with Enter, closes and returns focus to the trigger', async () => {
    const onSelect = vi.fn();
    render(<Demo mode="wide" onSelect={onSelect} />);
    await userEvent.click(screen.getByRole('button', { name: 'Actions' }));
    await userEvent.keyboard('{Enter}');
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.getByRole('button', { name: 'Actions' })).toHaveFocus();
  });

  it('keeps a disabled item announced and does nothing when chosen', async () => {
    const onSelect = vi.fn();
    render(<Demo mode="medium" onSelect={onSelect} />);
    await userEvent.click(screen.getByRole('button', { name: 'Actions' }));
    const off = screen.getByRole('menuitem', { name: 'Not available yet' });
    expect(off).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(off);
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });

  it('closes on Esc', async () => {
    render(<Demo mode="wide" />);
    await userEvent.click(screen.getByRole('button', { name: 'Actions' }));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('Menu on a phone', () => {
  it('opens the same items in a bottom sheet named by the label', async () => {
    const onSelect = vi.fn();
    render(<Demo mode="narrow" onSelect={onSelect} />);
    await userEvent.click(screen.getByRole('button', { name: 'Actions' }));
    expect(screen.getByRole('dialog', { name: 'PR actions' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Assign owner' }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Actions' })).toHaveFocus();
  });
});
