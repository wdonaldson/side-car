// @vitest-environment jsdom
import './test-setup.js';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Button, IconButton } from './Button.js';

describe('Button', () => {
  it('is a type=button button with its label', () => {
    render(<Button>Approve</Button>);
    const b = screen.getByRole('button', { name: 'Approve' });
    expect(b).toHaveAttribute('type', 'button');
    expect(b).toHaveClass('ui-btn');
  });

  it('takes a variant', () => {
    render(<Button variant="danger">Delete branch</Button>);
    expect(screen.getByRole('button')).toHaveClass('ui-btn--danger');
  });

  it('calls onClick', async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Go</Button>);
    await userEvent.click(screen.getByRole('button'));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('does not click when disabled', async () => {
    const onClick = vi.fn();
    render(<Button disabled onClick={onClick}>Go</Button>);
    await userEvent.click(screen.getByRole('button'));
    expect(onClick).not.toHaveBeenCalled();
    expect(screen.getByRole('button')).toBeDisabled();
  });

  it('while loading: busy, ignores clicks, keeps its label and stays focusable', async () => {
    const onClick = vi.fn();
    render(<Button loading onClick={onClick}>Posting</Button>);
    const b = screen.getByRole('button', { name: 'Posting' });
    expect(b).toHaveAttribute('aria-busy', 'true');
    expect(b).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(b);
    await userEvent.keyboard('{Enter}');
    expect(onClick).not.toHaveBeenCalled();
    expect(b).toHaveFocus();
    expect(b.querySelector('[data-icon="spinner"]')).not.toBeNull();
  });

  it('aria-disabled: announced as disabled, stays focusable, and is marked inert for its look', async () => {
    render(<Button aria-disabled="true">Approve</Button>);
    const b = screen.getByRole('button', { name: 'Approve' });
    expect(b).toHaveAttribute('aria-disabled', 'true');
    expect(b).toHaveAttribute('data-inert', 'true');
    expect(b).not.toHaveAttribute('aria-busy');
    await userEvent.tab();
    expect(b).toHaveFocus();
  });

  it('shows its icon, hidden from assistive technology', () => {
    render(<Button icon="check">Done</Button>);
    const svg = screen.getByRole('button').querySelector('svg');
    expect(svg).toHaveAttribute('data-icon', 'check');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
  });
});

describe('IconButton', () => {
  it('is named by its label', () => {
    render(<IconButton icon="close" label="Close panel" />);
    expect(screen.getByRole('button', { name: 'Close panel' })).toHaveClass('ui-btn--icon');
  });

  it('ignores clicks while loading', async () => {
    const onClick = vi.fn();
    render(<IconButton icon="close" label="Close" loading onClick={onClick} />);
    await userEvent.click(screen.getByRole('button'));
    expect(onClick).not.toHaveBeenCalled();
  });
});
