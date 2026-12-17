// @vitest-environment jsdom
import './test-setup.js';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider, useToast } from './Toast.js';

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: false }));
afterEach(() => vi.useRealTimers());

function Harness({ onUndo = () => undefined, second = false }: { onUndo?: () => void; second?: boolean }) {
  const toast = useToast();
  return (
    <>
      <button onClick={() => toast.show({ message: 'Snoozed billing-api#412 for a day', onUndo })}>Snooze</button>
      {second ? <button onClick={() => toast.show({ message: 'Hid docs#9', onUndo })}>Hide</button> : null}
    </>
  );
}
const mount = (props: Parameters<typeof Harness>[0] = {}) =>
  render(
    <ToastProvider>
      <Harness {...props} />
    </ToastProvider>,
  );
const tick = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const press = (name: string) => act(() => void fireEvent.click(screen.getByRole('button', { name })));

describe('Toast (AC-F18-3.6)', () => {
  it('offers Undo in a polite live region, and stays for 6 seconds', () => {
    mount();
    press('Snooze');
    const region = screen.getByTestId('toast-region');
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(region).toHaveTextContent('Snoozed billing-api#412 for a day');
    expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument();
    tick(5900);
    expect(screen.getByText('Snoozed billing-api#412 for a day')).toBeInTheDocument();
    tick(200);
    expect(screen.queryByText('Snoozed billing-api#412 for a day')).toBeNull();
  });

  it('has the live region in place before the first toast, so it is announced', () => {
    mount();
    expect(screen.getByTestId('toast-region')).toBeEmptyDOMElement();
  });

  it('Undo restores through the action and closes the toast, once', () => {
    const onUndo = vi.fn();
    mount({ onUndo });
    press('Snooze');
    press('Undo');
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    tick(7000);
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it('is paused while the pointer is on it and counts on afterwards', () => {
    mount();
    press('Snooze');
    const toast = screen.getByText('Snoozed billing-api#412 for a day').closest('.ui-toast') as HTMLElement;
    tick(4000);
    act(() => void fireEvent.pointerEnter(toast));
    tick(30_000);
    expect(screen.getByText('Snoozed billing-api#412 for a day')).toBeInTheDocument();
    act(() => void fireEvent.pointerLeave(toast));
    tick(1900);
    expect(screen.getByText('Snoozed billing-api#412 for a day')).toBeInTheDocument();
    tick(200);
    expect(screen.queryByText('Snoozed billing-api#412 for a day')).toBeNull();
  });

  it('is paused while focus is inside it', () => {
    mount();
    press('Snooze');
    const undo = screen.getByRole('button', { name: 'Undo' });
    tick(3000);
    act(() => undo.focus());
    tick(30_000);
    expect(screen.getByText('Snoozed billing-api#412 for a day')).toBeInTheDocument();
    act(() => undo.blur());
    tick(3100);
    expect(screen.queryByText('Snoozed billing-api#412 for a day')).toBeNull();
  });

  it('Esc dismisses it without undoing', async () => {
    const onUndo = vi.fn();
    mount({ onUndo });
    press('Snooze');
    act(() => void fireEvent.keyDown(document.body, { key: 'Escape' }));
    expect(screen.queryByText('Snoozed billing-api#412 for a day')).toBeNull();
    expect(onUndo).not.toHaveBeenCalled();
  });

  it('shows one toast at a time: a new one replaces the old and restarts the clock', () => {
    mount({ second: true });
    press('Snooze');
    tick(5000);
    press('Hide');
    expect(screen.queryByText('Snoozed billing-api#412 for a day')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Undo' })).toHaveLength(1);
    tick(5000);
    expect(screen.getByText('Hid docs#9')).toBeInTheDocument();
    tick(1100);
    expect(screen.queryByText('Hid docs#9')).toBeNull();
  });

  it('the toast can also be dismissed with a button, for a touch user', () => {
    mount();
    press('Snooze');
    press('Dismiss');
    expect(screen.queryByText('Snoozed billing-api#412 for a day')).toBeNull();
  });

  it('is usable without a provider only by failing loudly', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => render(<Harness />)).toThrow(/ToastProvider/);
  });
});

describe('Toast keyboard', () => {
  it('Undo is reachable by keyboard and Enter activates it', async () => {
    vi.useRealTimers();
    const onUndo = vi.fn();
    mount({ onUndo });
    await userEvent.click(screen.getByRole('button', { name: 'Snooze' }));
    screen.getByRole('button', { name: 'Undo' }).focus();
    await userEvent.keyboard('{Enter}');
    expect(onUndo).toHaveBeenCalledTimes(1);
  });
});
