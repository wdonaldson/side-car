// @vitest-environment jsdom
import './test-setup.js';
import { render, screen } from '@testing-library/react';
import type { QueueItem } from '@prdash/shared';
import { describe, expect, it } from 'vitest';
import { QueueCard } from './QueueCard.js';
import { QueueDetail } from './QueueDetail.js';
import { ITEMS } from './queue-fixtures.js';

// F04 T016 (AC-F04-1.2, AC-F04-2.1, AC-F04-3.1): the Author column, the "No owner" badge and the risk tag with its rule, on the row and in the details.
// Fictional data.

const base = ITEMS[0] as QueueItem;
const row = (over: Partial<QueueItem>): QueueItem => ({ ...base, ...over });
const noop = () => undefined;

describe('the Author column on a row', () => {
  it('@AC-F04-1.2 shows the agent and "for <name>" for an agent PR with an accountable human, and no badge', () => {
    render(<QueueCard item={row({ author: { kind: 'agent', agent: 'Autofix Agent', directedBy: 'Priya N.' } })} />);
    expect(screen.getByText('Autofix Agent')).toBeInTheDocument();
    expect(screen.getByText('(for Priya N.)')).toBeInTheDocument();
    expect(screen.queryByText('No owner')).not.toBeInTheDocument();
  });

  it('@AC-F04-2.1 badges an agent PR nobody is accountable for "No owner"', () => {
    render(<QueueCard item={row({ author: { kind: 'agent', agent: 'Autofix Agent' } })} />);
    expect(screen.getByText('No owner')).toBeInTheDocument();
  });

  it('@AC-F04-2.1 does not badge a PR whose owner is not known yet, and says so; and says when the author type is not known', () => {
    const { unmount } = render(<QueueCard item={row({ author: { kind: 'agent', agent: 'Autofix Agent', ownerUnknown: true } })} />);
    expect(screen.getByText('(owner not known yet)')).toBeInTheDocument();
    expect(screen.queryByText('No owner')).not.toBeInTheDocument();
    unmount();
    render(<QueueCard item={row({ author: { kind: 'unknown', name: 'svc-build' } })} />);
    expect(screen.getByText('(author type not known)')).toBeInTheDocument();
  });
});

describe('the risk tag', () => {
  it('@AC-F04-3.1 names the rule on the row, and the details give the rule and the matched path', () => {
    const item = row({ risk: 'high', riskFrom: 'Auth and payments, on src/auth/login.ts', riskRule: 'Auth and payments', riskPath: 'src/auth/login.ts' });
    const { unmount } = render(<QueueCard item={item} />);
    expect(screen.getByText('High risk: Auth and payments')).toBeInTheDocument();
    unmount();
    render(<QueueDetail item={item} missing={false} mode="wide" onClose={noop} onBackToList={noop} />);
    expect(screen.getByText('Risk rule').nextElementSibling).toHaveTextContent('Auth and payments');
    expect(screen.getByText('Matched path').nextElementSibling).toHaveTextContent('src/auth/login.ts');
  });

  it('@AC-F04-3.1 says "Risk unknown" with its reason and no rule when no tier could be judged', () => {
    const item = row({ risk: 'unknown', riskFrom: 'no risk rule gives it a tier, or one could not be judged' });
    const { unmount } = render(<QueueCard item={item} />);
    expect(screen.getByText('Risk unknown')).toBeInTheDocument();
    unmount();
    render(<QueueDetail item={item} missing={false} mode="wide" onClose={noop} onBackToList={noop} />);
    expect(screen.getByText('Matched path').nextElementSibling).toHaveTextContent('none');
  });
});
