// @vitest-environment jsdom
import './test-setup.js';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Button } from './Button.js';
import { Popover } from './Popover.js';

const Demo = ({ onOpenChange }: { onOpenChange?: (open: boolean) => void }) => (
  <>
    <Popover
      label="Filters"
      {...(onOpenChange === undefined ? {} : { onOpenChange })}
      trigger={(p) => <Button {...p}>Filters</Button>}
    >
      {(close) => (
        <div>
          <button>Only mine</button>
          <button onClick={close}>Done</button>
        </div>
      )}
    </Popover>
    <button>Elsewhere</button>
  </>
);

describe('Popover', () => {
  it('is closed at first and the trigger says so', () => {
    render(<Demo />);
    const trigger = screen.getByRole('button', { name: 'Filters' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens on click, names the panel and moves focus to its first control', async () => {
    render(<Demo />);
    const trigger = screen.getByRole('button', { name: 'Filters' });
    await userEvent.click(trigger);
    expect(screen.getByRole('dialog', { name: 'Filters' })).toBeInTheDocument();
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(trigger).toHaveAttribute('aria-controls', screen.getByRole('dialog').id);
    expect(screen.getByRole('button', { name: 'Only mine' })).toHaveFocus();
  });

  it('closes on Esc and returns focus to the trigger', async () => {
    render(<Demo />);
    const trigger = screen.getByRole('button', { name: 'Filters' });
    await userEvent.click(trigger);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it('closes on a click outside and when focus leaves', async () => {
    render(<Demo />);
    await userEvent.click(screen.getByRole('button', { name: 'Filters' }));
    await userEvent.click(screen.getByRole('button', { name: 'Elsewhere' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Filters' }));
    await userEvent.tab();
    await userEvent.tab();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('toggles from the trigger and lets the content close it', async () => {
    const onOpenChange = vi.fn();
    render(<Demo onOpenChange={onOpenChange} />);
    const trigger = screen.getByRole('button', { name: 'Filters' });
    await userEvent.click(trigger);
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onOpenChange.mock.calls).toEqual([[true], [false]]);
  });
});
