import { Button } from '../../ui/index.js';
import { Menu } from '../../ui/index.js';
import { Tag } from '../../ui/index.js';
import { Toggle } from '../../ui/index.js';
import { useState } from 'react';
import { ageLabel, changedLines, MOCK_USERS, stateOf, type MockPr } from './mock-prs.js';
import './sample.css';

const tone = (pr: MockPr) => {
  const state = stateOf(pr);
  return state === 'Needs your review' ? 'info' : state === 'Merged' ? 'success' : 'neutral';
};

/**
 * A queue card from the mock scenario's PR shape: state, labels and size. A card holds no controls (it is one
 * option of a listbox); actions live in the action column, see MockPrActions.
 */
export function MockPrCard({ pr }: { pr: MockPr }) {
  const state = stateOf(pr);
  const { additions, deletions } = changedLines(pr);
  return (
    <div className="sample-card">
      <span className="sample-card__title">{pr.title}</span>
      <span className="sample-card__meta">
        <span>
          {pr.repo} #{pr.number}
        </span>
        <span>{MOCK_USERS[pr.author] ?? pr.author}</span>
        <span>{ageLabel(pr.createdAt)}</span>
      </span>
      <span className="mock-card__tags">
        <Tag tone={tone(pr)} {...(state === 'Merged' ? { icon: 'check' as const } : state === 'Needs your review' ? { icon: 'requested' as const } : {})}>
          {state}
        </Tag>
        {pr.labels.includes('agent-authored') ? (
          <Tag tone="ai" icon="agent">
            Agent PR
          </Tag>
        ) : null}
        {pr.labels
          .filter((l) => l !== 'agent-authored')
          .map((l) => (
            <Tag key={l}>{l}</Tag>
          ))}
        <Tag>
          +{additions} −{deletions}
        </Tag>
      </span>
    </div>
  );
}

/** The action column for the selected PR: an actions menu and a setting switch. */
export function MockPrActions({ pr, onAction }: { pr: MockPr; onAction?: (id: string, pr: MockPr) => void }) {
  const agent = pr.labels.includes('agent-authored');
  const [auto, setAuto] = useState(false);
  const act = (id: string) => () => onAction?.(id, pr);
  return (
    <div className="sample-stack">
      <h2>
        {pr.repo} #{pr.number}
      </h2>
      <p>{pr.title}</p>
      <Menu
        label={`Actions for #${pr.number}`}
        trigger={(p) => (
          <Button {...p} icon="more">
            Actions
          </Button>
        )}
        items={[
          { id: 'open', label: 'Open in GitHub', icon: 'external', onSelect: act('open') },
          { id: 'snooze', label: 'Snooze until tomorrow', icon: 'stale', onSelect: act('snooze') },
          { id: 'owner', label: 'Assign an owner', icon: 'team', onSelect: act('owner'), disabled: !agent },
        ]}
      />
      <Toggle checked={auto} onChange={setAuto} label={`Auto-review ${pr.repo}`} hint="Runs on this machine only." />
    </div>
  );
}
