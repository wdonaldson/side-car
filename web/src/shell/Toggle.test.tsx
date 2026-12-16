// @vitest-environment jsdom
import './test-setup.js';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Toggle } from './Toggle.js';

function Harness({ start = false, disabled = false, hint }: { start?: boolean; disabled?: boolean; hint?: string }) {
  const [on, setOn] = useState(start);
  return <Toggle checked={on} onChange={setOn} label="Auto-review my PRs" disabled={disabled} {...(hint === undefined ? {} : { hint })} />;
}

describe('Toggle', () => {
  it('is a switch named by its label that reports its state', () => {
    render(<Harness />);
    const sw = screen.getByRole('switch', { name: 'Auto-review my PRs' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
  });

  it('flips on click, Space and Enter', async () => {
    render(<Harness />);
    const sw = screen.getByRole('switch');
    await userEvent.click(sw);
    expect(sw).toHaveAttribute('aria-checked', 'true');
    await userEvent.keyboard(' ');
    expect(sw).toHaveAttribute('aria-checked', 'false');
    await userEvent.keyboard('{Enter}');
    expect(sw).toHaveAttribute('aria-checked', 'true');
  });

  it('announces the hint with the switch', () => {
    render(<Harness hint="Runs on your machine only." />);
    expect(screen.getByRole('switch')).toHaveAccessibleDescription('Runs on your machine only.');
  });

  it('shows the on state without colour: a check mark in the thumb', () => {
    render(<Harness start />);
    expect(screen.getByRole('switch')).toHaveTextContent('✓');
  });

  it('does nothing when disabled and is skipped by Tab', async () => {
    const onChange = vi.fn();
    render(<Toggle checked={false} onChange={onChange} label="Notify me" disabled />);
    await userEvent.click(screen.getByRole('switch'));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('switch')).toBeDisabled();
  });
});
