// @vitest-environment jsdom
import './test-setup.js';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { AppFrame } from './AppFrame.js';
import { useLayoutMode } from './layout-mode.js';

function Mode() {
  return <p>mode: {useLayoutMode()}</p>;
}

describe('AppFrame', () => {
  it('has a banner with the top bar content and a main area with the screen', () => {
    render(
      <AppFrame topBar={<span>Top bar content</span>}>
        <p>Screen</p>
      </AppFrame>,
    );
    expect(screen.getByRole('banner')).toHaveTextContent('Top bar content');
    expect(screen.getByRole('main')).toHaveTextContent('Screen');
  });

  it('gives its children the layout mode, from the window or pinned', () => {
    window.innerWidth = 390;
    const a = render(
      <AppFrame topBar={null}>
        <Mode />
      </AppFrame>,
    );
    expect(screen.getByText('mode: narrow')).toBeInTheDocument();
    a.unmount();
    render(
      <AppFrame topBar={null} mode="wide">
        <Mode />
      </AppFrame>,
    );
    expect(screen.getByText('mode: wide')).toBeInTheDocument();
    expect(document.querySelector('.app-frame')).toHaveAttribute('data-mode', 'wide');
  });

  it('the skip link moves focus to the main area without touching the URL hash', async () => {
    render(
      <AppFrame topBar={<button>Settings</button>}>
        <p>Screen</p>
      </AppFrame>,
    );
    await userEvent.tab();
    const skip = screen.getByRole('link', { name: 'Skip to content' });
    expect(skip).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(screen.getByRole('main')).toHaveFocus();
    expect(window.location.hash).toBe('');
  });
});
