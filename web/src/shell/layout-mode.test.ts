import { describe, expect, it } from 'vitest';
import { layoutMode } from './layout-mode.js';

describe('layoutMode', () => {
  it('is narrow below 768, medium from 768 to 1279 and wide from 1280', () => {
    expect(layoutMode(360)).toBe('narrow');
    expect(layoutMode(390)).toBe('narrow');
    expect(layoutMode(767)).toBe('narrow');
    expect(layoutMode(768)).toBe('medium');
    expect(layoutMode(1279)).toBe('medium');
    expect(layoutMode(1280)).toBe('wide');
    expect(layoutMode(1920)).toBe('wide');
  });
});
