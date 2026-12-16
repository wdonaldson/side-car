// @vitest-environment jsdom
import './test-setup.js';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Icon, ICON_NAMES } from './Icon.js';

describe('Icon', () => {
  it('is hidden from assistive technology unless it has a label', () => {
    const { container } = render(<Icon name="check" />);
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('is an image with a name when labelled', () => {
    render(<Icon name="codeowner" label="Code owner" />);
    expect(screen.getByRole('img', { name: 'Code owner' })).toBeInTheDocument();
  });

  it('draws every icon in the set, in currentColor', () => {
    expect(ICON_NAMES.length).toBeGreaterThanOrEqual(19);
    for (const name of ICON_NAMES) {
      const { container, unmount } = render(<Icon name={name} />);
      const svg = container.querySelector('svg') as SVGElement;
      expect(svg.children.length, name).toBeGreaterThan(0);
      expect(svg).toHaveAttribute('stroke', 'currentColor');
      unmount();
    }
  });

  it('includes the reason icons', () => {
    for (const name of ['codeowner', 'requested', 'mention', 'team', 'stale', 'agent', 'ai'] as const) {
      expect(ICON_NAMES).toContain(name);
    }
  });
});
