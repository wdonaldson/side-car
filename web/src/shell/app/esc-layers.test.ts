import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearSelection, currentSelection, pushEscLayer, setEscSelection, topEscLayer, warnSelection } from './esc-layers.js';

const undo: Array<() => void> = [];
afterEach(() => {
  while (undo.length > 0) undo.pop()?.();
});

describe('Esc layers (AC-F18-2.4)', () => {
  it('has no layer by default, and the innermost layer is the one opened last', () => {
    expect(topEscLayer()).toBeUndefined();
    const outer = { onEscape: vi.fn() };
    const inner = { onEscape: vi.fn() };
    undo.push(pushEscLayer(outer));
    const popInner = pushEscLayer(inner);
    undo.push(popInner);
    expect(topEscLayer()).toBe(inner);
    popInner();
    expect(topEscLayer()).toBe(outer);
  });

  it('removing a layer twice does no harm', () => {
    const layer = { onEscape: vi.fn() };
    const pop = pushEscLayer(layer);
    pop();
    pop();
    expect(topEscLayer()).toBeUndefined();
  });
});

describe('multi-selection and Esc (FR-002)', () => {
  it('reports the count and starts unwarned', () => {
    undo.push(setEscSelection(3, vi.fn()));
    expect(currentSelection()).toEqual({ count: 3, warned: false });
  });

  it('is empty when no screen has a selection', () => {
    expect(currentSelection()).toEqual({ count: 0, warned: false });
  });

  it('remembers a warning until the selection changes', () => {
    const remove = setEscSelection(3, vi.fn());
    undo.push(remove);
    warnSelection();
    expect(currentSelection().warned).toBe(true);
    undo.push(setEscSelection(4, vi.fn()));
    expect(currentSelection()).toEqual({ count: 4, warned: false });
  });

  it('clears through the screen that owns the selection', () => {
    const clear = vi.fn();
    undo.push(setEscSelection(2, clear));
    clearSelection();
    expect(clear).toHaveBeenCalledTimes(1);
  });
});
