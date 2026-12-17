import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { Button, IconButton } from './Button.js';
import { Menu } from './Menu.js';

const onSelect = fn();

const items = [
  { id: 'snooze', label: 'Snooze until tomorrow', icon: 'stale', onSelect },
  { id: 'assign', label: 'Assign an owner', icon: 'team', onSelect },
  { id: 'open', label: 'Open in GitHub', icon: 'external', onSelect },
  { id: 'later', label: 'Merge when ready (not allowed by policy)', disabled: true, onSelect },
  { id: 'drop', label: 'Remove from my queue', icon: 'close', danger: true, onSelect },
] as const;

const meta = {
  title: 'UI/Menu',
  component: Menu,
  args: {
    label: 'PR actions',
    items: [...items],
    trigger: (p) => (
      <Button {...p} icon="more">
        Actions
      </Button>
    ),
  },
  beforeEach: () => {
    onSelect.mockClear();
  },
  decorators: [
    (Story) => (
      <div style={{ padding: 'var(--space-5) var(--space-3)', minBlockSize: '24rem' }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof Menu>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Tablet and desktop: a popover. Arrow keys move, Enter chooses, Esc closes and focus returns. */
export const Default: Story = {
  parameters: { layoutMode: 'wide' },
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Actions' });
    await userEvent.click(trigger);
    const menu = await within(document.body).findByRole('menu', { name: 'PR actions' });
    const rows = within(menu).getAllByRole('menuitem');
    await expect(rows).toHaveLength(5);
    await expect(rows[0]).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    await expect(rows[1]).toHaveFocus();
    await userEvent.keyboard('{End}');
    await expect(rows[4]).toHaveFocus();
    await userEvent.keyboard('{Home}{Enter}');
    await expect(onSelect).toHaveBeenCalledTimes(1);
    await expect(within(document.body).queryByRole('menu')).toBeNull();
    await expect(trigger).toHaveFocus();
  },
};

export const OpenOnDesktop: Story = {
  tags: ['snapshot'],
  parameters: { layoutMode: 'wide' },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Actions' }));
    await within(document.body).findByRole('menu');
  },
};

export const DisabledItemDoesNothing: Story = {
  parameters: { layoutMode: 'wide' },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Actions' }));
    const off = await within(document.body).findByRole('menuitem', { name: /Merge when ready/ });
    await expect(off).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(off);
    await expect(onSelect).not.toHaveBeenCalled();
    await expect(within(document.body).getByRole('menu')).toBeInTheDocument();
  },
};

export const EscapeClosesAndReturnsFocus: Story = {
  parameters: { layoutMode: 'medium' },
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Actions' });
    await userEvent.click(trigger);
    await within(document.body).findByRole('menu');
    await userEvent.keyboard('{Escape}');
    await expect(within(document.body).queryByRole('menu')).toBeNull();
    await expect(trigger).toHaveFocus();
  },
};

/** Phone: the same items in a bottom sheet with 44 px rows. */
export const OnPhoneAsASheet: Story = {
  parameters: { layoutMode: 'narrow' },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Actions' }));
    const sheet = await within(document.body).findByRole('dialog', { name: 'PR actions' });
    for (const row of within(sheet).getAllByRole('button').filter((b) => b.classList.contains('ui-menu-item'))) {
      await expect(row.getBoundingClientRect().height).toBeGreaterThanOrEqual(43.5);
    }
    await userEvent.click(within(sheet).getByRole('button', { name: 'Assign an owner' }));
    await expect(onSelect).toHaveBeenCalledTimes(1);
    await expect(within(document.body).queryByRole('dialog')).toBeNull();
  },
};

/** The sheet left open, for the visual snapshots. */
export const SheetOpen: Story = {
  tags: ['snapshot'],
  parameters: { layoutMode: 'narrow' },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Actions' }));
    await within(document.body).findByRole('dialog', { name: 'PR actions' });
  },
};

export const IconTrigger: Story = {
  parameters: { layoutMode: 'wide' },
  args: { trigger: (p) => <IconButton {...p} icon="more" label="More actions" /> },
};

export const RightToLeft: Story = {
  parameters: { layoutMode: 'wide' },
  decorators: [
    (Story) => (
      <div dir="rtl">
        <Story />
      </div>
    ),
  ],
  args: {
    label: 'إجراءات',
    trigger: (p) => <Button {...p}>إجراءات</Button>,
    items: [
      { id: 'a', label: 'تأجيل حتى الغد', onSelect },
      { id: 'b', label: 'تعيين مالك', onSelect },
    ],
  },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'إجراءات' }));
    await within(document.body).findByRole('menu');
  },
};
