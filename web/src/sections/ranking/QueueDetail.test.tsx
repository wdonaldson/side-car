// @vitest-environment jsdom
import './test-setup.js';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { QueueItem } from '@prdash/shared';
import { describe, expect, it } from 'vitest';
import { QueueDetail } from './QueueDetail.js';
import { ITEMS } from './queue-fixtures.js';

// F05 T011 (AC-F05-1.1, FR-001, FR-018): the details column mounts the readiness checklist and the actions the composition root gives it,
// in the prototype's order, with merge readiness and ranking collapsed.

const noop = () => undefined;
const first = ITEMS[0] as QueueItem;
const READY = { state: 'ready' as const, lines: [], blockers: [], unknownBecause: [] };
const mount = (item: QueueItem | undefined, over: { mode?: 'wide' | 'narrow'; actions?: (i: QueueItem) => React.ReactNode } = {}) =>
  render(<QueueDetail item={item} missing={false} mode={over.mode ?? 'wide'} onClose={noop} onBackToList={noop} actions={over.actions} />);

describe('the details column', () => {
  it('shows the sections in order: header with Open in source, actions, AI review, waiting, merge readiness, ranking and provenance', () => {
    mount({ ...first, readiness: READY }, { actions: () => <div role="group" aria-label="Actions" /> });
    const detail = screen.getByRole('article');
    const order = ['Actions', 'AI review', 'Waiting', 'Merge readiness', 'Ranking and provenance'];
    const at = (name: string) => {
      const el = within(detail).queryByRole('group', { name }) ?? within(detail).getByText(name, { selector: 'h3, .readiness__title' });
      return el;
    };
    const nodes = order.map(at);
    nodes.slice(1).forEach((n, i) => expect(nodes[i]?.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING, order[i + 1]).toBeTruthy());
    expect(within(detail).getByRole('link', { name: /Open in/ })).toBeInTheDocument();
  });

  it('gives the checklist the server\'s readiness, collapsed, with the verdict word; a row with none is "not known", never "ready"', () => {
    const { unmount } = mount({ ...first, readiness: READY });
    const ready = screen.getByText('Merge readiness').closest('details');
    expect(ready).not.toHaveAttribute('open');
    expect(within(ready as HTMLElement).getByText('ready')).toBeInTheDocument();
    unmount();
    const { readiness: _dropped, ...none } = first;
    mount(none as QueueItem);
    const unknown = screen.getByText('Merge readiness').closest('details') as HTMLElement;
    expect(within(unknown).getByText('not known')).toBeInTheDocument();
  });

  it('keeps Ranking and provenance collapsed, with the score on its header, and opens to the factors and the total', async () => {
    mount(first);
    const rank = screen.getByRole('heading', { name: 'Ranking and provenance' }).closest('details') as HTMLElement;
    expect(rank).not.toHaveAttribute('open');
    expect(within(rank).getByText(`score ${String(first.score)}`)).toBeInTheDocument();
    await userEvent.click(within(rank).getByText('Ranking and provenance'));
    expect(rank).toHaveAttribute('open');
    expect(within(rank).getByTestId('why-total')).toBeInTheDocument();
  });

  it('draws the actions the composition root gives it for the shown PR, and none when it gives none; no line promises them later', () => {
    const { unmount } = mount(first, { actions: (i) => <button type="button">{`act on ${i.title}`}</button> });
    expect(screen.getByRole('button', { name: `act on ${first.title}` })).toBeInTheDocument();
    expect(screen.queryByText(/arrive with the review screen/)).not.toBeInTheDocument();
    unmount();
    mount(first);
    expect(screen.queryByRole('button', { name: /act on/ })).not.toBeInTheDocument();
  });

  it('on a phone the PR is a page of its own with Back to the queue, and the actions and readiness come with it', () => {
    mount({ ...first, readiness: READY }, { mode: 'narrow', actions: () => <div role="group" aria-label="Actions" /> });
    expect(screen.getByRole('button', { name: 'Back to the queue' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Actions' })).toBeInTheDocument();
    expect(screen.getByText('Merge readiness')).toBeInTheDocument();
  });
});
