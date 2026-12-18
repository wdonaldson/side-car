// @vitest-environment jsdom
import './test-setup.js';
import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Button } from './Button.js';
import { SessionContext, createSession } from './session.js';
import { ErrorState } from './states.js';

// F18 T041 (#678, AC-F18-8.14): the session is lost once and everyone is told; a panel's own error does not stack on the app's message.

describe('the session', () => {
  it('starts signed in, is lost once however often it is told, and tells each listener once', () => {
    const session = createSession();
    const heard = vi.fn();
    const off = session.subscribe(heard);
    expect(session.lost()).toBe(false);
    session.lose();
    session.lose();
    expect(session.lost()).toBe(true);
    expect(heard).toHaveBeenCalledTimes(1);
    off();
    expect(session.subscribe(() => undefined)).toBeTypeOf('function');
  });

  it('a listener added after the loss hears it at once, so a late subscriber still stops', () => {
    const session = createSession();
    session.lose();
    const heard = vi.fn();
    session.subscribe(heard);
    expect(heard).toHaveBeenCalledTimes(1);
  });
});

describe('a panel error once the session is lost @AC-F18-8.14', () => {
  it('shows the panel error while signed in, and nothing (no Try again) once the session is lost', () => {
    const session = createSession();
    render(
      <SessionContext.Provider value={session}>
        <ErrorState title="Could not load the queue">
          <Button>Try again</Button>
        </ErrorState>
      </SessionContext.Provider>,
    );
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    act(() => session.lose());
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.queryByText('Could not load the queue')).toBeNull();
  });
});
