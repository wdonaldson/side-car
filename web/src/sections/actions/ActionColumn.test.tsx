// @vitest-environment jsdom
import './test-setup.js';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ACTIONS_ARRIVE_WITH, type QueueAuthor } from '@prdash/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActionColumn } from './ActionColumn.js';
import { actionsFor, hasAccountableHuman } from './action-model.js';

// F05 T010 (FR-012, FR-013): every action is present, disabled with the one reason, and cannot do anything.

const HUMAN: QueueAuthor = { kind: 'human', name: 'priya-raman' };
const OWNED_AGENT: QueueAuthor = { kind: 'agent', agent: 'build-bot', directedBy: 'sam-okafor' };
const UNOWNED_AGENT: QueueAuthor = { kind: 'agent', agent: 'build-bot' };
const UNKNOWN_OWNER_AGENT: QueueAuthor = { kind: 'agent', agent: 'build-bot', ownerUnknown: true };

afterEach(() => vi.restoreAllMocks());

describe('the action column', () => {
  it('lists Review, Approve, Request changes, Merge when ready, Snooze and Reassign, in that order', () => {
    render(<ActionColumn author={HUMAN} />);
    const names = screen.getAllByRole('button').map((b) => b.textContent);
    expect(names).toEqual(['Review', 'Approve', 'Request changes', 'Merge when ready', 'Snooze', 'Reassign']);
  });

  it('says "Assign owner" for an agent PR nobody directs, and "Reassign" for one somebody does', () => {
    const { unmount } = render(<ActionColumn author={UNOWNED_AGENT} />);
    expect(screen.getByRole('button', { name: 'Assign owner' })).toBeInTheDocument();
    unmount();
    render(<ActionColumn author={OWNED_AGENT} />);
    expect(screen.getByRole('button', { name: 'Reassign' })).toBeInTheDocument();
    expect(hasAccountableHuman(UNKNOWN_OWNER_AGENT)).toBe(false);
    expect(hasAccountableHuman(HUMAN)).toBe(true);
  });

  it('disables each with the reason, in its accessible description, and keeps it focusable', async () => {
    render(<ActionColumn author={HUMAN} />);
    for (const b of screen.getAllByRole('button')) {
      expect(b).toHaveAttribute('aria-disabled', 'true');
      expect(b).toHaveAccessibleDescription(ACTIONS_ARRIVE_WITH);
    }
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Review' })).toHaveFocus();
  });

  it('shows the reason in a tooltip on focus and on a click or tap', async () => {
    render(<ActionColumn author={HUMAN} />);
    await userEvent.tab();
    expect(await screen.findByRole('tooltip')).toHaveTextContent(ACTIONS_ARRIVE_WITH);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByRole('tooltip')).toHaveTextContent(ACTIONS_ARRIVE_WITH);
  });

  it('calls nothing: no request, no navigation, whatever is clicked or pressed', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const hash = window.location.hash;
    render(<ActionColumn author={HUMAN} />);
    for (const b of screen.getAllByRole('button')) {
      await userEvent.click(b);
      b.focus();
      await userEvent.keyboard('{Enter}');
      await userEvent.keyboard(' ');
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(window.location.hash).toBe(hash);
    vi.unstubAllGlobals();
  });

  it('gives every action the one reason, and the keys it lists are a, r and s', () => {
    const all = actionsFor(HUMAN);
    expect(new Set(all.map((a) => a.reason))).toEqual(new Set([ACTIONS_ARRIVE_WITH]));
    expect(all.filter((a) => a.key !== undefined).map((a) => a.key)).toEqual(['a', 'r', 's']);
  });
});
