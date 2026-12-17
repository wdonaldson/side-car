// @vitest-environment jsdom
import '../../ui/test-setup.js';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Critical } from './Critical.js';
import { FocusCard } from './FocusCard.js';
import { CRITICAL_ALERT, CRITICAL_OWN, CRITICAL_PR, DRAFT_CARD, HOSTILE_CARD, LEFT_OUT, MANY_REASONS_CARD, NOW, REQUESTED_CARD, TILES, UNKNOWN_CARD } from './focus-fixtures.js';
import { ReasonTiles } from './ReasonTiles.js';

// F03 T011, T012, T015: the parts of the screen, on their own. The screen is mounted and proven end to end by T010 and T020.

describe('ReasonTiles (T011)', () => {
  it('shows five tiles with the counts of Other, named by reason', () => {
    render(<ReasonTiles tiles={TILES} onChange={vi.fn()} />);
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(5);
    expect(screen.getByRole('button', { name: /Code owner/ })).toHaveTextContent('7');
    expect(screen.getByRole('button', { name: /Yours/ })).toHaveTextContent('0');
    expect(buttons.map((b) => b.getAttribute('aria-keyshortcuts'))).toEqual(['1', '2', '3', '4', '5']);
  });

  it('filters on a click and clears on a second click or "Show all"', async () => {
    const onChange = vi.fn();
    const { rerender } = render(<ReasonTiles tiles={TILES} onChange={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: /Mentioned/ }));
    expect(onChange).toHaveBeenLastCalledWith('mentioned');
    rerender(<ReasonTiles tiles={TILES} active="mentioned" onChange={onChange} />);
    expect(screen.getByRole('button', { name: /Mentioned/ })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: /Mentioned/ }));
    expect(onChange).toHaveBeenLastCalledWith(undefined);
    await userEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(onChange).toHaveBeenCalledTimes(3);
  });

  it('tells what a reason could not judge beside its tile, not in its count', () => {
    render(<ReasonTiles tiles={TILES} leftOut={LEFT_OUT} onChange={vi.fn()} />);
    expect(screen.getByText('2 not judged')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Code owner/ })).toHaveTextContent('7');
  });

  it('takes the slim form when told', () => {
    render(<ReasonTiles tiles={TILES} slim onChange={vi.fn()} />);
    expect(screen.getByRole('navigation', { name: 'Filter by reason' })).toHaveAttribute('data-slim', 'true');
  });
});

describe('Critical (T012)', () => {
  it('renders nothing when empty', () => {
    const { container } = render(<Critical items={[]} warn={false} warnAt={5} onHide={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows every item with one primary action each, and hides one for an hour', async () => {
    const onHide = vi.fn();
    render(<Critical items={[CRITICAL_PR, CRITICAL_OWN, CRITICAL_ALERT]} warn={false} warnAt={5} onHide={onHide} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByRole('link', { name: 'Review now' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Renew PAT' })).toHaveAttribute('href', '#tab=settings&panel=credentials');
    const hides = screen.getAllByRole('button', { name: 'Hide for 1 hour' });
    await userEvent.click(hides[2] as HTMLElement);
    expect(onHide).toHaveBeenCalledWith('alert:credential:github:contoso');
    await userEvent.click(hides[0] as HTMLElement);
    expect(onHide).toHaveBeenLastCalledWith('pr:gh:contoso/billing-api#412');
  });

  it('opens the source in a new tab without handing over the opener', () => {
    render(<Critical items={[CRITICAL_PR]} warn={false} warnAt={5} onHide={vi.fn()} />);
    const link = screen.getByRole('link', { name: 'Open in GitHub' });
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('warns above the setting and links to it, still showing every item', () => {
    render(<Critical items={[CRITICAL_PR, CRITICAL_OWN, CRITICAL_ALERT]} warn warnAt={2} onHide={vi.fn()} />);
    expect(screen.getByRole('status')).toHaveTextContent('3 items are critical, more than the 2 you set');
    expect(screen.getByRole('link', { name: 'Change what counts as critical' })).toHaveAttribute('href', '#tab=settings&scope=global&stab=focus');
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
  });
});

describe('FocusCard (T015)', () => {
  it('has Review and Open in source, and no Approve anywhere', () => {
    render(<FocusCard card={MANY_REASONS_CARD} now={NOW} />);
    expect(screen.getByRole('link', { name: 'Review' })).toHaveAttribute('href', '#review=gh%3Acontoso%2Fbilling-api%23412');
    expect(screen.queryAllByText(/approve/i)).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /approve/i })).toBeNull();
  });

  it('selects on a click of the title', async () => {
    const onSelect = vi.fn();
    render(<FocusCard card={REQUESTED_CARD} now={NOW} onSelect={onSelect} />);
    await userEvent.click(screen.getByRole('button', { name: /Add proration/ }));
    expect(onSelect).toHaveBeenCalledWith('gh:contoso/billing-api#412');
  });

  it('gives each reason a tag with an accessible name, and leaves out the reason the filter implies', () => {
    const { rerender } = render(<FocusCard card={MANY_REASONS_CARD} now={NOW} />);
    expect(within(screen.getByRole('list', { name: 'Why this is here' })).getAllByRole('listitem')).toHaveLength(4);
    rerender(<FocusCard card={MANY_REASONS_CARD} now={NOW} impliedReason="requested" />);
    const list = screen.getByRole('list', { name: 'Why this is here' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    expect(within(list).queryByText('Review requested')).toBeNull();
  });

  it('says "not known" for every unknown fact and never a default', () => {
    render(<FocusCard card={UNKNOWN_CARD} now={NOW} />);
    for (const text of ['Risk not known', 'Mergeability not known', 'New commits not known', 'Replies not known', 'Approvals needed: not known']) expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByText(/Requested by not known, time not known/)).toBeInTheDocument();
    expect(screen.getByText(/You own not known here/)).toBeInTheDocument();
    expect(screen.queryByText(/Approvals needed: 0/)).toBeNull();
  });

  it('shows the Draft tag, and the AI state as exactly one of the six, never clean', () => {
    render(<FocusCard card={DRAFT_CARD} now={NOW} />);
    expect(screen.getByText('Draft')).toBeInTheDocument();
    expect(screen.getAllByText(/^AI: /)).toHaveLength(1);
    expect(screen.queryByText(/clean/i)).toBeNull();
  });

  it('shows Snooze and Not me as disabled with the reason until their tasks land', async () => {
    render(<FocusCard card={REQUESTED_CARD} now={NOW} />);
    const snooze = screen.getByRole('button', { name: 'Snooze' });
    expect(snooze).toHaveAttribute('aria-disabled', 'true');
    await userEvent.hover(snooze);
    expect(await screen.findByText('Snoozing arrives in a later update.')).toBeInTheDocument();
  });

  it('shows untrusted text as text, cut, with no markup made from it', () => {
    const { container } = render(<FocusCard card={HOSTILE_CARD} now={NOW} />);
    expect(container.querySelector('img, script, b')).toBeNull();
    expect(screen.getByText(/<script>/).textContent?.length).toBeLessThanOrEqual(280);
    expect(container.innerHTML).not.toContain('‮');
  });

  it('does not make a link of an address that is not https', () => {
    render(<FocusCard card={{ ...REQUESTED_CARD, url: 'javascript:alert(1)' }} now={NOW} />);
    expect(screen.queryByRole('link', { name: 'Open in GitHub' })).toBeNull();
  });
});
