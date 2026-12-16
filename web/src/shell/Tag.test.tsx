// @vitest-environment jsdom
import './test-setup.js';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Tag } from './Tag.js';

describe('Tag', () => {
  it('always shows its text and defaults to the neutral tone', () => {
    render(<Tag>Needs review</Tag>);
    expect(screen.getByText('Needs review')).toBeVisible();
    expect(screen.getByText('Needs review').parentElement).toHaveAttribute('data-tone', 'neutral');
  });

  it('carries the tone and an icon next to the text', () => {
    render(
      <Tag tone="danger" icon="alert">
        High risk
      </Tag>,
    );
    const tag = screen.getByText('High risk').parentElement as HTMLElement;
    expect(tag).toHaveAttribute('data-tone', 'danger');
    expect(tag.querySelector('svg')).toHaveAttribute('data-icon', 'alert');
  });
});
