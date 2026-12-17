import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, within } from 'storybook/test';
import { Button } from './Button.js';
import { Popover } from './Popover.js';
import { Toggle } from './Toggle.js';
import { useState } from 'react';

const Filters = () => {
  const [mine, setMine] = useState(true);
  const [ai, setAi] = useState(false);
  return (
    <div style={{ display: 'grid', gap: 'var(--space-1)' }}>
      <Toggle checked={mine} onChange={setMine} label="Only PRs waiting on me" />
      <Toggle checked={ai} onChange={setAi} label="Only with AI findings" />
    </div>
  );
};

const meta = {
  title: 'UI/Popover',
  component: Popover,
  args: {
    label: 'Filters',
    trigger: (p) => (
      <Button icon="settings" {...p}>
        Filters
      </Button>
    ),
    children: <Filters />,
  },
  decorators: [
    (Story) => (
      <div style={{ padding: 'var(--space-5) var(--space-3)', minBlockSize: '22rem' }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof Popover>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Closed: Story = {
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Filters' });
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  },
};

export const Open: Story = {
  tags: ['snapshot'],
  args: { open: true },
};

/** Opens with the keyboard, moves focus in, and Esc puts focus back on the trigger. */
export const KeyboardOpenAndEscape: Story = {
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Filters' });
    await userEvent.tab();
    await expect(trigger).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    const panel = await within(document.body).findByRole('dialog', { name: 'Filters' });
    await expect(panel.contains(document.activeElement)).toBe(true);
    await userEvent.keyboard('{Escape}');
    await expect(within(document.body).queryByRole('dialog')).toBeNull();
    await expect(trigger).toHaveFocus();
  },
};

export const NearTheEnd: Story = {
  decorators: [
    (Story) => (
      <div style={{ padding: 'var(--space-5) var(--space-3)', minBlockSize: '22rem', display: 'flex', justifyContent: 'flex-end' }}>
        <Story />
      </div>
    ),
  ],
  args: { open: true },
  play: async () => {
    const panel = await within(document.body).findByRole('dialog', { name: 'Filters' });
    const box = panel.getBoundingClientRect();
    await expect(box.left).toBeGreaterThanOrEqual(0);
    await expect(box.right).toBeLessThanOrEqual(window.innerWidth);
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
  args: {
    open: true,
    label: 'عوامل التصفية',
    trigger: (p) => <Button {...p}>عوامل التصفية</Button>,
    children: <Toggle checked onChange={() => undefined} label="طلبات السحب المنتظرة مني فقط" />,
  },
};
