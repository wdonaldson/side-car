// @vitest-environment jsdom
import './test-setup.js';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError, type CriteriaPreviewResponse } from '@prdash/shared';
import { describe, expect, it } from 'vitest';
import { PREVIEW, SMALL_DOCS, fakeCriteriaApi } from './criteria-fixtures.js';
import { Preview } from './Preview.js';

// F17 T026 (AC-F17-2.2): the preview beside the editor, over fictional PRs. The service's own answer is proven in server/test/criteria-explain.test.ts.

const draftOf = (cap: number) => ({ ...SMALL_DOCS, when: { fact: 'size.linesChanged', op: 'lte', value: cap } });
const WAIT = 5;

describe('the preview', () => {
  it('asks nothing while nothing has changed, and says how to see it', () => {
    const api = fakeCriteriaApi();
    render(<Preview api={api} draft={draftOf(50)} changed={false} wait={WAIT} />);
    expect(screen.getByText('Change a condition to see who would join or leave.')).toBeInTheDocument();
    expect(api.previews).toHaveLength(0);
  });

  it('says who would join and leave, how many match, and which PRs could not be judged', async () => {
    const api = fakeCriteriaApi();
    render(<Preview api={api} draft={draftOf(80)} changed wait={WAIT} />);
    expect(await screen.findByText(/Matches 6 of 14 PRs, it was 5\. 2 PRs would join and 1 PR would leave\./)).toBeInTheDocument();
    expect(api.previews[0]?.criterion.when).toEqual({ fact: 'size.linesChanged', op: 'lte', value: 80 });
    const join = within(screen.getByRole('region', { name: 'Would join' }));
    expect(join.getByText('acme/api#412')).toBeInTheDocument();
    expect(join.getByText('Clarify the retry text in the docs')).toBeInTheDocument();
    expect(join.getAllByText('Now yes, was no')).toHaveLength(2);
    expect(within(screen.getByRole('region', { name: 'Would leave' })).getByText('Now no, was yes')).toBeInTheDocument();
    expect(screen.getByText(/2 PRs could not be judged, because a fact is unknown for them\. They are left out, not counted as a miss\./)).toBeInTheDocument();
  });

  it('opens a PR\'s trace as text, one line a condition with its verdict, indented by depth', async () => {
    const user = userEvent.setup();
    render(<Preview api={fakeCriteriaApi()} draft={draftOf(80)} changed wait={WAIT} />);
    await user.click(await screen.findByText('Why, for acme/api#412'));
    const lines = screen.getAllByText(/Changed lines is at most 80: 34/);
    expect(lines[0]?.closest('li')).toHaveAttribute('data-result', 'true');
    expect(lines[0]?.closest('li')?.getAttribute('style')).toContain('--depth: 1');
  });

  it('shows a PR title as text, never as markup', async () => {
    const first = PREVIEW.joins[0] as (typeof PREVIEW.joins)[number];
    const hostile: CriteriaPreviewResponse = { ...PREVIEW, joins: [{ ...first, title: '<img src=x onerror=alert(1)>' }], joined: 1 };
    const { container } = render(<Preview api={fakeCriteriaApi({ preview: () => hostile })} draft={draftOf(80)} changed wait={WAIT} />);
    expect(await screen.findByText('<img src=x onerror=alert(1)>')).toBeInTheDocument();
    expect(container.querySelector('img')).toBeNull();
  });

  it('waits for a value to be filled in rather than asking with a blank, and keeps what it last showed', async () => {
    const api = fakeCriteriaApi();
    const { rerender } = render(<Preview api={api} draft={draftOf(80)} changed wait={WAIT} />);
    await screen.findByText(/Matches 6 of 14/);
    rerender(<Preview api={api} draft={undefined} changed wait={WAIT} />);
    expect(screen.getByText('Fill in every value to see the preview.')).toBeInTheDocument();
    expect(screen.getByText(/Matches 6 of 14/)).toBeInTheDocument();
    expect(api.previews).toHaveLength(1);
  });

  it('asks once for a burst of changes, with the last one', async () => {
    const api = fakeCriteriaApi();
    const { rerender } = render(<Preview api={api} draft={draftOf(1)} changed wait={40} />);
    rerender(<Preview api={api} draft={draftOf(10)} changed wait={40} />);
    rerender(<Preview api={api} draft={draftOf(100)} changed wait={40} />);
    await screen.findByText(/Matches 6 of 14/);
    expect(api.previews).toHaveLength(1);
    expect(api.previews[0]?.criterion.when).toEqual({ fact: 'size.linesChanged', op: 'lte', value: 100 });
  });

  it('keeps the last answer, marked out of date, while the next one loads, and shows only the newest answer', async () => {
    const waiting: ((r: CriteriaPreviewResponse) => void)[] = [];
    const api = fakeCriteriaApi({ preview: (req) => (req.criterion.when as { value: number }).value === 80 ? PREVIEW : new Promise<CriteriaPreviewResponse>((res) => waiting.push(res)) });
    const { rerender } = render(<Preview api={api} draft={draftOf(80)} changed wait={WAIT} />);
    await screen.findByText(/Matches 6 of 14/);
    rerender(<Preview api={api} draft={draftOf(90)} changed wait={WAIT} />);
    expect(await screen.findByText('Updating the preview…')).toBeInTheDocument();
    expect(screen.getByText(/Matches 6 of 14/).closest('.crit-preview__body')).toHaveAttribute('data-stale');
    await waitFor(() => expect(waiting).toHaveLength(1));
    rerender(<Preview api={api} draft={draftOf(95)} changed wait={WAIT} />);
    await waitFor(() => expect(waiting).toHaveLength(2));
    // the newer answer first, then the older one arrives late and is ignored
    await act(async () => {
      waiting[1]?.({ ...PREVIEW, matching: 9, joined: 5, left: 0, leaves: [] });
      waiting[0]?.({ ...PREVIEW, matching: 1 });
    });
    expect(await screen.findByText(/Matches 9 of 14/)).toBeInTheDocument();
    expect(screen.queryByText(/Matches 1 of 14/)).not.toBeInTheDocument();
  });

  it('says so when the criterion is not valid yet, and lists the reasons', async () => {
    const api = fakeCriteriaApi({ preview: () => ({ ok: false, reason: 'invalid', issues: [{ criterionId: SMALL_DOCS.id, path: 'when', message: 'a fast-path criterion may not use the ai fact "ai.state"', floor: 'ai-quarantine' }] }) });
    render(<Preview api={api} draft={draftOf(80)} changed wait={WAIT} />);
    expect(await screen.findByText('The preview waits until the criterion is valid.')).toBeInTheDocument();
    expect(screen.getByText(/may not use the ai fact/)).toBeInTheDocument();
  });

  it('says when it could not read, keeps the last answer and offers to try again', async () => {
    const user = userEvent.setup();
    let fail = false;
    const api = fakeCriteriaApi();
    const real = api.criteriaPreview;
    api.criteriaPreview = (req) => (fail ? Promise.reject(new ApiError(500, 'internal', 'The queue could not be read.')) : real(req));
    const { rerender } = render(<Preview api={api} draft={draftOf(80)} changed wait={WAIT} />);
    await screen.findByText(/Matches 6 of 14/);
    fail = true;
    rerender(<Preview api={api} draft={draftOf(90)} changed wait={WAIT} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('The preview could not be read. The queue could not be read.');
    expect(screen.getByText(/Matches 6 of 14/)).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });

  it('says when nobody would join or leave, and when the queue has no PRs', async () => {
    const same = { ...PREVIEW, was: 6, joined: 0, left: 0, joins: [], leaves: [], unknown: 0 };
    const { unmount } = render(<Preview api={fakeCriteriaApi({ preview: () => same })} draft={draftOf(80)} changed wait={WAIT} />);
    expect(await screen.findByText(/Matches 6 of 14 PRs \(no change\)/)).toBeInTheDocument();
    expect(screen.getByText('Nobody would join or leave.')).toBeInTheDocument();
    unmount();
    render(<Preview api={fakeCriteriaApi({ preview: () => ({ ...same, considered: 0, was: 0, matching: 0 }) })} draft={draftOf(80)} changed wait={WAIT} />);
    expect(await screen.findByText('There are no open PRs in your queue to judge.')).toBeInTheDocument();
  });

  it('cuts a long list and says how many there are', async () => {
    const more = { ...PREVIEW, joined: 63 };
    render(<Preview api={fakeCriteriaApi({ preview: () => more })} draft={draftOf(80)} changed wait={WAIT} />);
    expect(await screen.findByText('Showing the 2 best ranked of 63.')).toBeInTheDocument();
  });

  it('goes back to the hint when the edits are taken back', async () => {
    const api = fakeCriteriaApi();
    const { rerender } = render(<Preview api={api} draft={draftOf(80)} changed wait={WAIT} />);
    await screen.findByText(/Matches 6 of 14/);
    rerender(<Preview api={api} draft={draftOf(50)} changed={false} wait={WAIT} />);
    expect(screen.getByText('Change a condition to see who would join or leave.')).toBeInTheDocument();
    expect(screen.queryByText(/Matches 6 of 14/)).not.toBeInTheDocument();
  });
});
