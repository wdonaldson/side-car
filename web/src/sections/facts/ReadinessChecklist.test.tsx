// @vitest-environment jsdom
import './test-setup.js';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ReadinessChecklist } from './ReadinessChecklist.js';
import { NAME_MAX, clip, summaryOf } from './readiness-labels.js';
import { APPROVALS_SHORT, CHECK_FAILING, DRAFT, GATING_AND_NOT, LONG_NAMES, READY, RULES_NOT_READ, RULES_UNREADABLE, THREADS_AND_CONFLICT, WAITING } from './readiness-fixtures.js';

// F05 T009 (AC-F05-1.1, FR-001 to FR-006, FR-017): the checklist shows the server's readiness as it came; what is not known says so, with why.

const open = (r: Parameters<typeof ReadinessChecklist>[0]['readiness']) => render(<ReadinessChecklist readiness={r} defaultOpen />);
const lineOf = (name: string) => screen.getByText(name).closest('li') as HTMLElement;

describe('the header', () => {
  it('is collapsed, one word, and the first thing in the way', () => {
    render(<ReadinessChecklist readiness={CHECK_FAILING} />);
    const details = screen.getByText('Merge readiness').closest('details') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(within(details).getByText('not ready')).toBeInTheDocument();
    expect(within(details).getByText('Required checks: 1 of 2 required failed')).toBeInTheDocument();
  });

  it('opens on a click and lists the lines in order', async () => {
    render(<ReadinessChecklist readiness={READY} />);
    await userEvent.click(screen.getByText('Merge readiness'));
    expect((screen.getByText('Merge readiness').closest('details') as HTMLDetailsElement).open).toBe(true);
    const labels = screen.getAllByRole('listitem').filter((li) => li.classList.contains('readiness__line')).map((li) => li.querySelector('.readiness__label')?.textContent);
    expect(labels).toEqual(['Required checks', 'Approvals', 'Threads', 'Conflicts', 'Accountable human', 'Linked work item']);
  });

  it('says ready, not ready or not known, and for unknown names the first thing not known and why', () => {
    expect(summaryOf(READY)).toEqual({ word: 'ready' });
    expect(summaryOf(THREADS_AND_CONFLICT)).toEqual({ word: 'not ready', detail: 'Threads: 3 threads unresolved' });
    expect(summaryOf(RULES_UNREADABLE).word).toBe('not known');
    expect(summaryOf(RULES_UNREADABLE).detail).toContain("the token cannot read this repository's branch rules");
    expect(summaryOf(WAITING).detail).toBe('Required checks: 1 of 2 required still running');
  });

  it('a PR the server gave no readiness for is "not known" with a cause, never ready (FR-017)', () => {
    render(<ReadinessChecklist readiness={undefined} defaultOpen />);
    expect(screen.getByText('not known')).toBeInTheDocument();
    expect(screen.getByText('Merge readiness is not known: the server has not given it for this PR.')).toBeInTheDocument();
    expect(screen.queryByText('ready')).not.toBeInTheDocument();
  });
});

describe('the lines', () => {
  it('shows a state by a word as well as an icon: met, not met, waiting and not known', () => {
    open(THREADS_AND_CONFLICT);
    expect(within(lineOf('Threads')).getByText('Not met')).toBeInTheDocument();
    expect(within(lineOf('Required checks')).getByText('Met')).toBeInTheDocument();
    open(WAITING);
    expect(screen.getAllByText('Waiting').length).toBeGreaterThan(0);
    open(RULES_NOT_READ);
    expect(screen.getAllByText('Not known').length).toBeGreaterThan(0);
  });

  it('puts required and optional checks in two groups, and an optional failure does not change the line', () => {
    open(READY);
    const required = screen.getByRole('group', { name: 'Required' });
    const optional = screen.getByRole('group', { name: 'Optional (does not change the result)' });
    expect(within(required).getByText('build')).toBeInTheDocument();
    expect(within(optional).getByText('coverage-report')).toBeInTheDocument();
    expect(within(optional).getByText('failed')).toBeInTheDocument();
    expect(within(lineOf('Required checks')).getByText('Met')).toBeInTheDocument();
  });

  it('lists the checks that exist as "required status not known" when the rules could not be read, and says why in words', () => {
    open(RULES_UNREADABLE);
    const group = screen.getByRole('group', { name: 'Required status not known' });
    expect(within(group).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['build passed (required status not known)', 'lint failed (required status not known)']);
    expect(within(lineOf('Required checks')).getByText(/the token cannot read this repository's branch rules/)).toBeInTheDocument();
    expect(within(lineOf('Accountable human')).getByText(/accountable human not known yet/)).toBeInTheDocument();
    // Nothing unknown is shown as a count of zero meeting a need.
    expect(within(lineOf('Approvals')).getByText(/how many are needed is not known/)).toBeInTheDocument();
  });

  it('lists the required reviewers by name or team with their own state', () => {
    open(APPROVALS_SHORT);
    const list = screen.getByRole('list', { name: 'Required reviewers' });
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['acme/payments-owners (team) waiting', 'sam-okafor (account) approved', 'jun-takeda (account) changes requested']);
  });

  it('marks a line the platform does not require, and gates one it does', () => {
    open(GATING_AND_NOT);
    expect(within(lineOf('Threads')).getByText(/the platform does not require this/)).toBeInTheDocument();
    expect(within(lineOf('Linked work item')).queryByText(/does not require/)).not.toBeInTheDocument();
    expect(within(lineOf('Linked work item')).getByText('required by policy: none linked')).toBeInTheDocument();
    expect(within(lineOf('Branch up to date')).getByText('Not met')).toBeInTheDocument();
  });

  it('shows a draft line only when the server sends it', () => {
    open(DRAFT);
    expect(within(lineOf('Draft')).getByText('a draft cannot merge')).toBeInTheDocument();
    open(READY);
    expect(screen.queryAllByText('Draft')).toHaveLength(1);
  });

  it('cuts a long name for the page, keeps the whole one in the title, and renders PR text as text', () => {
    open(LONG_NAMES);
    const cut = screen.getAllByText((_, el) => el?.classList.contains('readiness__name') === true && (el.textContent ?? '').endsWith('…'));
    expect(cut.length).toBe(2);
    for (const el of cut) {
      expect((el.textContent ?? '').length).toBe(NAME_MAX);
      expect(el.getAttribute('title')?.length).toBeGreaterThan(NAME_MAX);
    }
    expect(clip('build')).toBe('build');
  });

  it('renders markup in a name as text', () => {
    const r = { ...READY, lines: [{ id: 'checks' as const, state: 'met' as const, gates: true, text: '1 of 1 required passed', checks: [{ name: '<img src=x onerror=alert(1)>', state: 'success' as const, required: true }] }] };
    open(r);
    expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeInTheDocument();
    expect(document.querySelector('img')).toBeNull();
  });
});
