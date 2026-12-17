import { vi } from 'vitest';

/**
 * jsdom has no layout. This gives SplitView a container of `total` px whose side panes are as wide as their
 * `--w-left` / `--w-right` variables say (or the defaults), which is what the real grid would give them.
 */
export function mockSplitGeometry(total = 1400, defaults = { left: 200, right: 320 }): () => void {
  const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    let width = 0;
    let left = 0;
    if (this.classList.contains('split-view')) width = total;
    else if (this.classList.contains('split-left') || this.classList.contains('split-right')) {
      const side = this.classList.contains('split-left') ? 'left' : 'right';
      const parent = this.parentElement as HTMLElement;
      const set = parent.style.getPropertyValue(`--w-${side}`);
      width = this.hidden ? 0 : set === '' ? defaults[side] : parseFloat(set);
      left = side === 'left' ? 0 : total - width;
    }
    return { x: left, y: 0, left, top: 0, width, height: 0, right: left + width, bottom: 0, toJSON: () => ({}) } as DOMRect;
  });
  return () => spy.mockRestore();
}

export function memoryStore(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => void (data[k] = v),
    removeItem: (k: string) => void Reflect.deleteProperty(data, k),
  };
}
