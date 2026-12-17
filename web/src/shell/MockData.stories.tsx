import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { CardList } from '../ui/index.js';
import { ErrorState } from '../ui/index.js';
import { Button } from '../ui/index.js';
import { useState } from 'react';
import { MockPrActions, MockPrCard } from './sample/MockPrCard.js';
import { MOCK_PRS, type MockPr } from './sample/mock-prs.js';

const onAction = fn();

const meta = {
  title: 'Samples/From the mock scenario',
  component: CardList<MockPr>,
  parameters: {
    docs: { description: { component: 'Cards built from the PR shape the mock GitHub server serves (`mocks/scenarios/default.json`). A test fails when this data drifts from the scenario.' } },
  },
  args: {
    label: 'Pull requests',
    items: MOCK_PRS,
    getKey: (p: MockPr) => `${p.repo}#${p.number}`,
    renderCard: (p: MockPr) => <MockPrCard pr={p} />,
  },
  beforeEach: () => {
    onAction.mockClear();
  },
} satisfies Meta<typeof CardList<MockPr>>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Every state the scenario produces: asked of you, draft, agent PR, bug, merged. */
export const Queue: Story = {
  tags: ['snapshot'],
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getAllByRole('option')).toHaveLength(6);
    await expect(c.getByText('Needs your review')).toBeInTheDocument();
    await expect(c.getByText('Draft')).toBeInTheDocument();
    await expect(c.getByText('Merged')).toBeInTheDocument();
    await expect(c.getByText('Agent PR')).toBeInTheDocument();
  },
};

const Selected = () => {
  const [key, setKey] = useState<string | null>(null);
  const pr = MOCK_PRS.find((p) => `${p.repo}#${p.number}` === key);
  return (
    <div style={{ display: 'grid', gap: 'var(--space-3)', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 20rem), 1fr))' }}>
      <CardList<MockPr>
        label="Pull requests"
        items={MOCK_PRS}
        getKey={(p) => `${p.repo}#${p.number}`}
        renderCard={(p) => <MockPrCard pr={p} />}
        selectedKey={key}
        onSelect={(k) => setKey(k)}
      />
      {pr === undefined ? <p>Select a pull request.</p> : <MockPrActions pr={pr} onAction={onAction} />}
    </div>
  );
};

/** Select a card, then use its actions menu and setting switch in the action column. */
export const SelectAndAct: StoryObj = {
  parameters: { layoutMode: 'wide' },
  render: () => <Selected />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(c.getAllByRole('option')[0] as HTMLElement);
    await userEvent.click(await c.findByRole('button', { name: 'Actions' }));
    await userEvent.click(await within(document.body).findByRole('menuitem', { name: 'Snooze until tomorrow' }));
    await expect(onAction).toHaveBeenCalledWith('snooze', expect.objectContaining({ number: 101 }));
    const sw = c.getByRole('switch', { name: /Auto-review contoso\/web-app/ });
    await userEvent.click(sw);
    await expect(sw).toHaveAttribute('aria-checked', 'true');
  },
};

export const Empty: Story = { args: { items: [] } };

/** The scenario can fail a request; the list shows what happened and how to continue. */
export const SourceFailed: StoryObj = {
  render: () => (
    <ErrorState tone="warning" title="GitHub (contoso) did not answer" hint="Showing the last list from 10 minutes ago. Posting is paused until it answers.">
      <Button variant="primary">Retry now</Button>
    </ErrorState>
  ),
};
