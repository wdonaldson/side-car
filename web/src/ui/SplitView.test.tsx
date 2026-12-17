// @vitest-environment jsdom
import './test-setup.js';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LayoutModeContext, type LayoutMode } from './layout-mode.js';
import { SplitView, type SplitViewProps } from './SplitView.js';
import { memoryStore, mockSplitGeometry } from './test-geometry.js';

let restore: () => void;
beforeEach(() => {
  restore = mockSplitGeometry();
});
afterEach(() => restore());

function view(mode: LayoutMode, props: Partial<SplitViewProps> = {}, store = memoryStore()) {
  const ui = (p: Partial<SplitViewProps>) => (
    <LayoutModeContext.Provider value={mode}>
      <SplitView
        layoutId="queue"
        leftLabel="Views"
        left={<button>left button</button>}
        middleLabel="Pull requests"
        middle={<button>middle button</button>}
        rightLabel="Actions"
        right={<button>right button</button>}
        storage={store}
        {...p}
      />
    </LayoutModeContext.Provider>
  );
  const result = render(ui(props));
  return { ...result, store, rerender: (p: Partial<SplitViewProps>) => result.rerender(ui({ ...props, ...p })) };
}

const root = () => document.querySelector('.split-view') as HTMLElement;
const leftWidth = () => root().style.getPropertyValue('--w-left');
const rightWidth = () => root().style.getPropertyValue('--w-right');
const saved = (store: ReturnType<typeof memoryStore>) => JSON.parse(store.data['prdash.cols.queue'] ?? 'null') as unknown;

describe('SplitView layout by mode', () => {
  it('wide: three panes and two dividers', () => {
    view('wide');
    expect(screen.getAllByRole('separator')).toHaveLength(2);
    expect(screen.getByRole('region', { name: 'Views' })).toBeVisible();
    expect(screen.getByRole('region', { name: 'Pull requests' })).toBeVisible();
    expect(screen.getByRole('complementary', { name: 'Actions' })).toBeVisible();
    expect(root()).toHaveAttribute('data-layout', 'lmr');
  });

  it('medium: only the left divider shows and the right pane is a closed drawer', () => {
    view('medium');
    const seps = screen.getAllByRole('separator');
    expect(seps).toHaveLength(1);
    expect(seps[0]).toHaveAccessibleName('Resize Views');
    const drawer = document.querySelector('.split-right') as HTMLElement;
    expect(drawer).toHaveAttribute('data-open', 'false');
    expect(drawer).toHaveAttribute('inert');
  });

  it('narrow: no dividers and one pane at a time, the others stay mounted', () => {
    const { rerender } = view('narrow');
    expect(screen.queryAllByRole('separator')).toHaveLength(0);
    expect(screen.getByText('middle button')).toBeVisible();
    expect(screen.getByText('left button', { selector: 'button' })).not.toBeVisible();
    rerender({ activePane: 'right' });
    expect(screen.getByText('right button')).toBeVisible();
    expect(screen.getByText('middle button')).not.toBeVisible();
    rerender({ activePane: 'left' });
    expect(screen.getByText('left button')).toBeVisible();
  });

  it('two panes: left and middle, or middle and right, each with one divider', () => {
    const a = view('wide', { right: undefined });
    expect(screen.getAllByRole('separator')).toHaveLength(1);
    expect(root()).toHaveAttribute('data-layout', 'lm');
    a.unmount();
    view('wide', { left: undefined });
    expect(screen.getAllByRole('separator')).toHaveLength(1);
    expect(screen.getByRole('separator')).toHaveAccessibleName('Resize Actions');
    expect(root()).toHaveAttribute('data-layout', 'mr');
  });

  it('falls back to the middle pane when the active pane does not exist', () => {
    view('narrow', { activePane: 'right', right: undefined });
    expect(screen.getByText('middle button')).toBeVisible();
  });
});

describe('SplitView keyboard', () => {
  it('ArrowRight and ArrowLeft move the left divider by one step and keep the width', async () => {
    const { store } = view('wide');
    const sep = screen.getByRole('separator', { name: 'Resize Views' });
    await userEvent.click(sep);
    await userEvent.keyboard('{ArrowRight}');
    expect(leftWidth()).toBe('216px');
    expect(saved(store)).toEqual({ left: 216 });
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(leftWidth()).toBe('184px');
  });

  it('ArrowLeft grows the right pane (its divider moves left)', async () => {
    view('wide');
    screen.getByRole('separator', { name: 'Resize Actions' }).focus();
    await userEvent.keyboard('{ArrowLeft}');
    expect(rightWidth()).toBe('336px');
  });

  it('Shift takes a large step', async () => {
    view('wide');
    screen.getByRole('separator', { name: 'Resize Views' }).focus();
    await userEvent.keyboard('{Shift>}{ArrowRight}{/Shift}');
    expect(leftWidth()).toBe('264px');
  });

  it('stops at the minimum left width', async () => {
    view('wide');
    screen.getByRole('separator', { name: 'Resize Views' }).focus();
    await userEvent.keyboard('{Shift>}{ArrowLeft}{ArrowLeft}{/Shift}');
    expect(leftWidth()).toBe('140px');
  });

  it('never lets the middle pane go below 360px', async () => {
    view('wide', {}, memoryStore({ 'prdash.cols.queue': JSON.stringify({ left: 700, right: 340 }) }));
    screen.getByRole('separator', { name: 'Resize Views' }).focus();
    await userEvent.keyboard('{Shift>}{ArrowRight}{/Shift}');
    // 1400 total - 360 middle - 340 right
    expect(leftWidth()).toBe('700px');
  });

  it('Home resets the width of the divider used and forgets it', async () => {
    const { store } = view('wide');
    const sep = screen.getByRole('separator', { name: 'Resize Views' });
    sep.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(saved(store)).not.toBeNull();
    await userEvent.keyboard('{Home}');
    expect(leftWidth()).toBe('');
    expect(rightWidth()).toBe('');
    expect(saved(store)).toBeNull();
  });

  it('Home on one divider keeps the other pane\'s saved width (#608)', async () => {
    const { store } = view('wide');
    screen.getByRole('separator', { name: 'Resize Views' }).focus();
    await userEvent.keyboard('{ArrowRight}');
    screen.getByRole('separator', { name: 'Resize Actions' }).focus();
    await userEvent.keyboard('{ArrowLeft}');
    expect(leftWidth()).toBe('216px');
    expect(rightWidth()).toBe('336px');
    await userEvent.keyboard('{Home}');
    expect(rightWidth()).toBe('');
    expect(leftWidth()).toBe('216px');
    expect(saved(store)).toEqual({ left: 216 });
    screen.getByRole('separator', { name: 'Resize Views' }).focus();
    await userEvent.keyboard('{Home}');
    expect(leftWidth()).toBe('');
    expect(saved(store)).toBeNull();
  });

  it('double-click resets only that divider', async () => {
    const { store } = view('wide');
    const left = screen.getByRole('separator', { name: 'Resize Views' });
    left.focus();
    await userEvent.keyboard('{ArrowRight}');
    screen.getByRole('separator', { name: 'Resize Actions' }).focus();
    await userEvent.keyboard('{ArrowLeft}');
    await userEvent.dblClick(left);
    expect(leftWidth()).toBe('');
    expect(rightWidth()).toBe('336px');
    expect(saved(store)).toEqual({ right: 336 });
  });

  it('exposes its value to assistive technology', () => {
    view('wide');
    const sep = screen.getByRole('separator', { name: 'Resize Views' });
    expect(sep).toHaveAttribute('aria-orientation', 'vertical');
    expect(sep).toHaveAttribute('aria-valuenow', '200');
    expect(sep).toHaveAttribute('aria-valuemin', '140');
    expect(sep).toHaveAttribute('aria-valuemax', String(1400 - 360 - 320));
    expect(sep).toHaveAttribute('tabindex', '0');
  });
});

describe('SplitView drag', () => {
  const drag = (sep: HTMLElement, from: number, to: number) => {
    fireEvent.pointerDown(sep, { button: 0, clientX: from, pointerId: 1 });
    fireEvent.pointerMove(sep, { clientX: to, pointerId: 1 });
  };

  it('resizes the left pane to follow the pointer and keeps it on release', () => {
    const { store } = view('wide');
    const sep = screen.getByRole('separator', { name: 'Resize Views' });
    drag(sep, 200, 350);
    expect(leftWidth()).toBe('350px');
    expect(saved(store)).toBeNull(); // not saved until the pointer is released
    fireEvent.pointerUp(sep, { pointerId: 1 });
    expect(saved(store)).toEqual({ left: 350 });
  });

  it('resizes the right pane from the right edge', () => {
    view('wide');
    const sep = screen.getByRole('separator', { name: 'Resize Actions' });
    drag(sep, 1080, 1000);
    fireEvent.pointerUp(sep, { pointerId: 1 });
    expect(rightWidth()).toBe('400px');
  });

  it('clamps so the middle pane keeps 360px, and the left pane keeps its minimum', () => {
    view('wide');
    const sep = screen.getByRole('separator', { name: 'Resize Views' });
    drag(sep, 200, 1390);
    expect(leftWidth()).toBe(`${1400 - 360 - 320}px`);
    fireEvent.pointerMove(sep, { clientX: 5, pointerId: 1 });
    expect(leftWidth()).toBe('140px');
    fireEvent.pointerUp(sep, { pointerId: 1 });
  });

  it('clamps the right pane against the middle minimum', () => {
    view('wide');
    const sep = screen.getByRole('separator', { name: 'Resize Actions' });
    drag(sep, 1080, 0);
    fireEvent.pointerUp(sep, { pointerId: 1 });
    expect(rightWidth()).toBe(`${1400 - 360 - 200}px`);
  });

  it('ignores moves when no drag started and non-primary buttons', () => {
    view('wide');
    const sep = screen.getByRole('separator', { name: 'Resize Views' });
    fireEvent.pointerMove(sep, { clientX: 500, pointerId: 1 });
    expect(leftWidth()).toBe('');
    fireEvent.pointerDown(sep, { button: 2, clientX: 200, pointerId: 1 });
    fireEvent.pointerMove(sep, { clientX: 500, pointerId: 1 });
    expect(leftWidth()).toBe('');
  });
});

describe('SplitView persistence', () => {
  it('restores widths saved for the layout', () => {
    view('wide', {}, memoryStore({ 'prdash.cols.queue': JSON.stringify({ left: 260, right: 400 }) }));
    expect(leftWidth()).toBe('260px');
    expect(rightWidth()).toBe('400px');
  });

  it('keeps widths per layout', () => {
    const store = memoryStore({ 'prdash.cols.review': JSON.stringify({ left: 300 }) });
    view('wide', { layoutId: 'queue' }, store);
    expect(leftWidth()).toBe('');
  });

  it('survives a reload: a second view on the same store starts where the first left off', async () => {
    const first = view('wide');
    screen.getByRole('separator', { name: 'Resize Views' }).focus();
    await userEvent.keyboard('{ArrowRight}{ArrowRight}');
    const store = first.store;
    first.unmount();
    view('wide', {}, store);
    expect(leftWidth()).toBe('232px');
  });

  it('fits stored widths to a smaller window without forgetting them', () => {
    const store = memoryStore({ 'prdash.cols.queue': JSON.stringify({ left: 900, right: 400 }) });
    view('wide', {}, store);
    // The right pane gives way first (down to its 280 minimum), then the left one keeps what is left.
    expect(rightWidth()).toBe('280px');
    expect(leftWidth()).toBe(`${1400 - 360 - 280}px`);
    expect(saved(store)).toEqual({ left: 900, right: 400 });
  });

  it('works with no storage', async () => {
    view('wide', { storage: null });
    screen.getByRole('separator', { name: 'Resize Views' }).focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(leftWidth()).toBe('216px');
  });

  it('shares the left width between medium and wide, and ignores the right width in a drawer', () => {
    view('medium', {}, memoryStore({ 'prdash.cols.queue': JSON.stringify({ left: 260, right: 400 }) }));
    expect(leftWidth()).toBe('260px');
    expect(rightWidth()).toBe('');
  });
});

describe('SplitView drawer (medium)', () => {
  it('opens: focus moves into it, Esc closes it, and focus returns to the opener', async () => {
    const onChange = vi.fn();
    const Harness = () => {
      const [open, setOpen] = useState(false);
      return (
        <LayoutModeContext.Provider value="medium">
          <button onClick={() => setOpen(true)}>Actions</button>
          <SplitView
            layoutId="queue"
            middleLabel="Pull requests"
            middle={<p>list</p>}
            rightLabel="Actions panel"
            right={<button>approve</button>}
            drawerOpen={open}
            onDrawerOpenChange={(o) => {
              onChange(o);
              setOpen(o);
            }}
            storage={memoryStore()}
          />
        </LayoutModeContext.Provider>
      );
    };
    render(<Harness />);
    const opener = screen.getByRole('button', { name: 'Actions' });
    opener.focus();
    await userEvent.click(opener);
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
    expect(document.querySelector('.split-right')).toHaveAttribute('data-open', 'true');
    await userEvent.keyboard('{Escape}');
    expect(onChange).toHaveBeenLastCalledWith(false);
    expect(opener).toHaveFocus();
    expect(document.querySelector('.split-right')).toHaveAttribute('data-open', 'false');
  });

  it('closes from its Close button and from the dimmed area', async () => {
    const onChange = vi.fn();
    view('medium', { drawerOpen: true, onDrawerOpenChange: onChange });
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onChange).toHaveBeenLastCalledWith(false);
    fireEvent.click(document.querySelector('.split-scrim') as HTMLElement);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('has no drawer chrome in the wide layout', () => {
    view('wide', { drawerOpen: true });
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    expect(document.querySelector('.split-scrim')).toBeNull();
  });
});
