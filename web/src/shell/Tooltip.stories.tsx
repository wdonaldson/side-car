import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, within } from 'storybook/test';
import { Button, IconButton } from './Button.js';
import { Tag } from './Tag.js';
import { Tooltip } from './Tooltip.js';

const meta = {
  title: 'UI/Tooltip',
  component: Tooltip,
  args: { content: 'Snooze this pull request until tomorrow', children: <Button>Snooze</Button> },
  decorators: [
    (Story) => (
      <div style={{ padding: 'var(--space-5)' }}>
        <Story />
      </div>
    ),
  ],
  parameters: { docs: { description: { component: 'Shown on hover and keyboard focus, dismissed with Esc, hoverable. On touch a focusable non-control (a tag) opens it as a popover on tap.' } } },
} satisfies Meta<typeof Tooltip>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const button = within(canvasElement).getByRole('button', { name: 'Snooze' });
    await userEvent.hover(button);
    const tip = await within(document.body).findByRole('tooltip');
    await expect(tip).toHaveTextContent('Snooze this pull request');
    await expect(button).toHaveAccessibleDescription('Snooze this pull request until tomorrow');
    await userEvent.unhover(button);
  },
};

export const Open: Story = { args: { open: true } };

export const Below: Story = { args: { open: true, placement: 'bottom' } };

export const KeyboardFocus: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.tab();
    await expect(within(canvasElement).getByRole('button')).toHaveFocus();
    await expect(await within(document.body).findByRole('tooltip')).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await expect(within(document.body).queryByRole('tooltip')).toBeNull();
  },
};

export const LongContent: Story = {
  args: {
    open: true,
    content: 'Review requested of you because you are a code owner of billing/reconciliation, and nobody else on the team has looked at it for three days. UnbrokenTextThatKeepsGoingAndGoingWithoutAnySpacesAtAll',
  },
};

/** The bubble stays inside the viewport at the edge instead of scrolling the page sideways. */
export const NearEdge: Story = {
  args: { open: true, content: 'A tooltip close to the right edge of the screen', children: <IconButton icon="settings" label="Settings" variant="default" /> },
  decorators: [
    (Story) => (
      <div style={{ display: 'flex', justifyContent: 'flex-end', padding: 'var(--space-5) 0' }}>
        <Story />
      </div>
    ),
  ],
  play: async () => {
    const tip = await within(document.body).findByRole('tooltip');
    const box = tip.getBoundingClientRect();
    await expect(box.right).toBeLessThanOrEqual(window.innerWidth);
    await expect(box.left).toBeGreaterThanOrEqual(0);
    await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(document.documentElement.clientWidth);
  },
};

export const OnTag: Story = {
  args: { focusable: true, content: 'Codeowner of billing/reconciliation', children: <Tag icon="codeowner">Code owner</Tag> },
};

export const RightToLeft: Story = {
  args: { open: true, content: 'تأجيل هذا الطلب حتى الغد', children: <Button>تأجيل</Button> },
  decorators: [
    (Story) => (
      <div dir="rtl" style={{ padding: 'var(--space-5)' }}>
        <Story />
      </div>
    ),
  ],
};
