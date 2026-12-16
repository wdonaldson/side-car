// @vitest-environment jsdom
import './test-setup.js';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Button } from './Button.js';
import { EmptyState, ErrorState, LoadingRows } from './states.js';

describe('states', () => {
  it('loading rows are busy and say so', () => {
    render(<LoadingRows label="Loading pull requests" />);
    expect(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('Loading pull requests')).toBeInTheDocument();
  });

  it('an empty state says what is empty and offers a way out', () => {
    render(
      <EmptyState title="No pull requests wait on you" hint="Everything is handled.">
        <Button>Show all open</Button>
      </EmptyState>,
    );
    expect(screen.getByRole('status')).toHaveTextContent('No pull requests wait on you');
    expect(screen.getByRole('button', { name: 'Show all open' })).toBeInTheDocument();
  });

  it('an error state is an alert with the title, the hint and the way forward', async () => {
    const retry = vi.fn();
    render(
      <ErrorState title="Could not load pull requests" hint="GitHub did not answer. Your cached list is not shown.">
        <Button onClick={retry}>Retry</Button>
      </ErrorState>,
    );
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Could not load pull requests');
    expect(alert).toHaveTextContent('Your cached list is not shown');
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('a warning error state marks its tone and works without actions', () => {
    render(<ErrorState tone="warning" title="You are offline" />);
    expect(screen.getByRole('alert')).toHaveAttribute('data-tone', 'warning');
    expect(screen.queryByRole('button')).toBeNull();
  });
});
