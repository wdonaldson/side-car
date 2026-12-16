// @vitest-environment jsdom
import './test-setup.js';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Tag } from './Tag.js';
import { Tooltip } from './Tooltip.js';

const tip = () => screen.queryByRole('tooltip');

describe('Tooltip', () => {
  it('shows on hover and describes the trigger, then hides on leave', async () => {
    render(
      <Tooltip content="Raised by auto-review">
        <button>AI</button>
      </Tooltip>,
    );
    expect(tip()).toBeNull();
    await userEvent.hover(screen.getByRole('button'));
    expect(tip()).toHaveTextContent('Raised by auto-review');
    expect(screen.getByRole('button')).toHaveAccessibleDescription('Raised by auto-review');
    await userEvent.unhover(screen.getByRole('button'));
    await waitFor(() => expect(tip()).toBeNull());
  });

  it('shows on keyboard focus and hides on blur', async () => {
    render(
      <>
        <Tooltip content="Code owner">
          <button>Owner</button>
        </Tooltip>
        <button>Other</button>
      </>,
    );
    await userEvent.tab();
    expect(tip()).toHaveTextContent('Code owner');
    await userEvent.tab();
    await waitFor(() => expect(tip()).toBeNull());
  });

  it('Esc dismisses it without moving focus', async () => {
    render(
      <Tooltip content="Code owner">
        <button>Owner</button>
      </Tooltip>,
    );
    await userEvent.tab();
    await userEvent.keyboard('{Escape}');
    expect(tip()).toBeNull();
    expect(screen.getByRole('button')).toHaveFocus();
  });

  it('stays open while the pointer is over the bubble (hoverable)', async () => {
    render(
      <Tooltip content="Details you can select">
        <button>Info</button>
      </Tooltip>,
    );
    await userEvent.hover(screen.getByRole('button'));
    fireEvent.pointerLeave(screen.getByRole('button').parentElement as HTMLElement, { pointerType: 'mouse' });
    fireEvent.pointerEnter(tip() as HTMLElement, { pointerType: 'mouse' });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 200));
    });
    expect(tip()).not.toBeNull();
  });

  it('a focusable non-control (a tag) gets a tab stop and a tap opens it as a popover', async () => {
    render(
      <>
        <Tooltip content="Review requested of you" focusable>
          <Tag tone="info">Requested</Tag>
        </Tooltip>
        <p>elsewhere</p>
      </>,
    );
    const tag = screen.getByText('Requested').parentElement as HTMLElement;
    expect(tag).toHaveAttribute('tabindex', '0');
    expect(tag).toHaveAttribute('data-tappable');
    fireEvent.pointerDown(tag, { pointerType: 'touch' });
    fireEvent.click(tag);
    expect(tip()).toHaveTextContent('Review requested of you');
    fireEvent.pointerDown(screen.getByText('elsewhere'), { pointerType: 'touch' });
    expect(tip()).toBeNull();
    fireEvent.pointerDown(tag, { pointerType: 'touch' });
    fireEvent.click(tag);
    fireEvent.pointerDown(tag, { pointerType: 'touch' });
    fireEvent.click(tag);
    expect(tip()).toBeNull();
  });

  it('a real touch tap (focus, then click) opens it once and does not close it again', () => {
    render(
      <Tooltip content="Review requested of you" focusable>
        <Tag tone="info">Requested</Tag>
      </Tooltip>,
    );
    const tag = screen.getByText('Requested').parentElement as HTMLElement;
    fireEvent.pointerDown(tag, { pointerType: 'touch' });
    act(() => tag.focus());
    fireEvent.click(tag);
    expect(tip()).not.toBeNull();
  });

  it('keyboard focus after a touch still opens it', async () => {
    render(
      <>
        <Tooltip content="Code owner" focusable>
          <Tag>Owner</Tag>
        </Tooltip>
        <button>Other</button>
      </>,
    );
    const tag = screen.getByText('Owner').parentElement as HTMLElement;
    fireEvent.pointerDown(tag, { pointerType: 'touch' });
    await userEvent.keyboard('{Tab}');
    expect(tag).toHaveFocus();
    expect(tip()).not.toBeNull();
  });

  it('a touch on a plain button does not open it (the tap is the action)', () => {
    render(
      <Tooltip content="Snooze">
        <button>Z</button>
      </Tooltip>,
    );
    const b = screen.getByRole('button');
    expect(b).not.toHaveAttribute('tabindex');
    fireEvent.pointerDown(b, { pointerType: 'touch' });
    fireEvent.pointerEnter(b.parentElement as HTMLElement, { pointerType: 'touch' });
    fireEvent.click(b);
    expect(tip()).toBeNull();
  });

  it('can be controlled', () => {
    const onOpenChange = vi.fn();
    const { rerender } = render(
      <Tooltip content="Pinned" open onOpenChange={onOpenChange}>
        <button>X</button>
      </Tooltip>,
    );
    expect(tip()).toHaveTextContent('Pinned');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
    rerender(
      <Tooltip content="Pinned" open={false} onOpenChange={onOpenChange}>
        <button>X</button>
      </Tooltip>,
    );
    expect(tip()).toBeNull();
  });

  it('puts the bubble in the document body so panes cannot clip it', async () => {
    render(
      <div style={{ overflow: 'hidden' }}>
        <Tooltip content="Not clipped">
          <button>X</button>
        </Tooltip>
      </div>,
    );
    await userEvent.hover(screen.getByRole('button'));
    expect(tip()?.parentElement).toBe(document.body);
  });
});
