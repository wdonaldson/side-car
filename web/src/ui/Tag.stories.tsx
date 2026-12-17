import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, within } from 'storybook/test';
import { Tag } from './Tag.js';
import { Tooltip } from './Tooltip.js';

const meta = {
  title: 'UI/Tag',
  component: Tag,
  args: { children: 'Needs review' },
  decorators: [
    (Story) => (
      <div style={{ padding: 'var(--space-3)' }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof Tag>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** Every tone carries text; colour is never the only signal. */
export const Tones: Story = {
  tags: ['snapshot'],
  render: () => (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
      <Tag>Needs review</Tag>
      <Tag tone="info" icon="requested">Requested</Tag>
      <Tag tone="success" icon="check">Checks passed</Tag>
      <Tag tone="warning" icon="stale">Stale 5d</Tag>
      <Tag tone="danger" icon="alert">High risk</Tag>
      <Tag tone="ai" icon="ai">AI: 2 findings</Tag>
    </div>
  ),
};

export const ReasonIcons: Story = {
  render: () => (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
      <Tag icon="codeowner">Code owner</Tag>
      <Tag icon="mention">Mention</Tag>
      <Tag icon="team">Team</Tag>
      <Tag icon="agent">Agent PR</Tag>
    </div>
  ),
};

export const LongText: Story = {
  args: { tone: 'warning', icon: 'alert', children: 'Waiting on a reviewer from the billing reconciliation platform team for more than two working weeks' },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: '16rem', padding: 'var(--space-3)' }}>
        <Story />
      </div>
    ),
  ],
};

export const RightToLeft: Story = {
  args: { tone: 'danger', icon: 'alert', children: 'مخاطرة عالية' },
  decorators: [
    (Story) => (
      <div dir="rtl" style={{ padding: 'var(--space-3)' }}>
        <Story />
      </div>
    ),
  ],
};

/** A tag with a tooltip: focusable with the keyboard; on touch a tap opens it as a popover. */
export const WithTooltip: Story = {
  render: () => (
    <Tooltip content="Raised to the top of your queue by auto-review" focusable>
      <Tag tone="ai" icon="ai">Raised by AI</Tag>
    </Tooltip>
  ),
  play: async ({ canvasElement }) => {
    await userEvent.tab();
    const tag = within(canvasElement).getByText('Raised by AI').parentElement as HTMLElement;
    await expect(tag).toHaveFocus();
    await expect(await within(document.body).findByRole('tooltip')).toHaveTextContent('Raised to the top');
    await userEvent.keyboard('{Escape}');
    await expect(within(document.body).queryByRole('tooltip')).toBeNull();
  },
};
