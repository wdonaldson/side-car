// @vitest-environment jsdom
import './test-setup.js';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { topEscLayer } from './app/esc-layers.js';
import { clearDrafts, draftKey, hasDraft, useDraft } from './useDraft.js';

beforeEach(() => clearDrafts());
afterEach(() => clearDrafts());

const opts = (onClose = vi.fn()) => ({ onClose });

describe('useDraft @AC-F18-2.4', () => {
  it('keeps the typed text and says whether there is anything to lose', () => {
    const { result } = renderHook(() => useDraft('review/7|file/a.ts:12', opts()));
    expect(result.current.text).toBe('');
    expect(result.current.dirty).toBe(false);
    act(() => result.current.setText('Looks good, but check the null case'));
    expect(result.current.text).toBe('Looks good, but check the null case');
    expect(result.current.dirty).toBe(true);
    act(() => result.current.setText('   '));
    expect(result.current.dirty).toBe(false);
  });

  it('gives the text back when the place is restored, and not to another place or anchor (the draft half of AC-F18-1.2; the review half is T004)', () => {
    const key = draftKey('#review=7', 'file/a.ts:12');
    const first = renderHook(() => useDraft(key, opts()));
    act(() => first.result.current.setText('half a thought'));
    first.unmount();
    expect(hasDraft(key)).toBe(true);
    const back = renderHook(() => useDraft(key, opts()));
    expect(back.result.current.text).toBe('half a thought');
    const other = renderHook(() => useDraft(draftKey('#review=7', 'file/a.ts:13'), opts()));
    expect(other.result.current.text).toBe('');
    const otherPlace = renderHook(() => useDraft(draftKey('#review=8', 'file/a.ts:12'), opts()));
    expect(otherPlace.result.current.text).toBe('');
  });

  it('follows the key when it changes', () => {
    const a = draftKey('#review=7', 'a');
    const b = draftKey('#review=7', 'b');
    const { result, rerender } = renderHook(({ k }) => useDraft(k, opts()), { initialProps: { k: a } });
    act(() => result.current.setText('for a'));
    rerender({ k: b });
    expect(result.current.text).toBe('');
    rerender({ k: a });
    expect(result.current.text).toBe('for a');
  });

  it('Esc on an empty composer closes it with no question', () => {
    const o = opts();
    const { result } = renderHook(() => useDraft('k', o));
    act(() => result.current.escape());
    expect(o.onClose).toHaveBeenCalledTimes(1);
    expect(result.current.asking).toBe(false);
  });

  it('Esc on a composer with text asks first, and closes nothing yet', () => {
    const o = opts();
    const { result } = renderHook(() => useDraft('k', o));
    act(() => result.current.setText('keep me'));
    act(() => result.current.escape());
    expect(result.current.asking).toBe(true);
    expect(o.onClose).not.toHaveBeenCalled();
    expect(result.current.text).toBe('keep me');
  });

  it('keeping the text closes the question and leaves the draft; discarding drops it and closes', () => {
    const o = opts();
    const { result } = renderHook(() => useDraft('k', o));
    act(() => result.current.setText('keep me'));
    act(() => result.current.escape());
    act(() => result.current.keep());
    expect(result.current.asking).toBe(false);
    expect(result.current.text).toBe('keep me');
    expect(o.onClose).not.toHaveBeenCalled();

    act(() => result.current.escape());
    act(() => result.current.discard());
    expect(result.current.asking).toBe(false);
    expect(result.current.text).toBe('');
    expect(hasDraft('k')).toBe(false);
    expect(o.onClose).toHaveBeenCalledTimes(1);
  });

  it('a sent comment clears the draft without asking', () => {
    const { result } = renderHook(() => useDraft('k', opts()));
    act(() => result.current.setText('sent'));
    act(() => result.current.clear());
    expect(result.current.text).toBe('');
    expect(hasDraft('k')).toBe(false);
  });

  it('is the innermost Esc layer while open, so Esc reaches it before Back, and leaves when closed', () => {
    const o = opts();
    const { result, rerender, unmount } = renderHook(({ open }) => useDraft('k', { ...o, open }), { initialProps: { open: true } });
    act(() => result.current.setText('x'));
    act(() => topEscLayer()?.onEscape());
    expect(result.current.asking).toBe(true);
    rerender({ open: false });
    expect(topEscLayer()).toBeUndefined();
    rerender({ open: true });
    expect(topEscLayer()).toBeDefined();
    unmount();
    expect(topEscLayer()).toBeUndefined();
  });

  it('keeps drafts in memory only: nothing is written to browser storage or sent anywhere (ADR-0004)', () => {
    const local = vi.spyOn(Storage.prototype, 'setItem');
    const fetcher = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}'));
    const { result } = renderHook(() => useDraft('k', opts()));
    act(() => result.current.setText('private words'));
    expect(local).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
    expect(JSON.stringify(Object.entries(localStorage))).not.toContain('private words');
    expect(JSON.stringify(Object.entries(sessionStorage))).not.toContain('private words');
    local.mockRestore();
    fetcher.mockRestore();
  });
});
