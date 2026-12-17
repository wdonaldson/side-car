import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect, userEvent, within } from 'storybook/test';
import { Toggle } from './Toggle.js';

const Stateful = ({ start, ...rest }: { start: boolean; label: string; hint?: string; disabled?: boolean }) => {
  const [on, setOn] = useState(start);
  return <Toggle checked={on} onChange={setOn} {...rest} />;
};

const meta = {
  title: 'UI/Toggle',
  component: Toggle,
  args: { checked: false, onChange: () => undefined, label: 'Review my PRs automatically' },
  decorators: [
    (Story) => (
      <div style={{ padding: 'var(--space-3)', maxInlineSize: '32rem' }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof Toggle>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Off: Story = {
  render: () => <Stateful start={false} label="Review my PRs automatically" />,
  play: async ({ canvasElement }) => {
    const sw = within(canvasElement).getByRole('switch', { name: 'Review my PRs automatically' });
    await expect(sw).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(sw);
    await expect(sw).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(sw);
    await expect(sw).toHaveAttribute('aria-checked', 'false');
  },
};

export const On: Story = { render: () => <Stateful start label="Review my PRs automatically" /> };

export const WithHint: Story = {
  render: () => <Stateful start={false} label="Auto-review agent PRs" hint="Runs on this machine in a separate worktree. Nothing is posted without your click." />,
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole('switch')).toHaveAccessibleDescription(/Nothing is posted without your click/);
  },
};

export const DisabledOff: Story = { render: () => <Stateful start={false} label="Notify me about new PRs" hint="Turned off by your administrator." disabled /> };
export const DisabledOn: Story = { render: () => <Stateful start label="Notify me about new PRs" disabled /> };

export const LongLabel: Story = {
  render: () => (
    <Stateful start label="Raise the priority of pull requests that touch the billing reconciliation ledger or any of its generated migration files" />
  ),
};

export const KeyboardFocus: Story = {
  render: () => <Stateful start={false} label="Show closed PRs in History" />,
  play: async ({ canvasElement }) => {
    await userEvent.tab();
    const sw = within(canvasElement).getByRole('switch');
    await expect(sw).toHaveFocus();
    await userEvent.keyboard(' ');
    await expect(sw).toHaveAttribute('aria-checked', 'true');
  },
};

export const RightToLeft: Story = {
  decorators: [
    (Story) => (
      <div dir="rtl">
        <Story />
      </div>
    ),
  ],
  render: () => <Stateful start label="مراجعة طلبات السحب تلقائيا" hint="يعمل على هذا الجهاز فقط." />,
};

/** The states side by side, for the visual snapshots. */
export const AllStates: Story = {
  tags: ['snapshot'],
  render: () => (
    <div style={{ display: 'grid', gap: 'var(--space-2)' }}>
      <Stateful start={false} label="Off" />
      <Stateful start label="On" />
      <Stateful start={false} label="Off with a hint" hint="Says what turning it on does." />
      <Stateful start={false} label="Disabled, off" disabled />
      <Stateful start label="Disabled, on" disabled />
    </div>
  ),
};
