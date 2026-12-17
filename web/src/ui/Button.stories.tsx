import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { Button, IconButton } from './Button.js';
import { ICON_NAMES } from './Icon.js';
import { Tooltip } from './Tooltip.js';

const meta = {
  title: 'UI/Button',
  component: Button,
  args: { children: 'Approve', onClick: fn() },
  argTypes: { variant: { control: 'inline-radio', options: ['default', 'primary', 'ghost', 'danger'] }, icon: { control: 'select', options: [undefined, ...ICON_NAMES] } },
  decorators: [
    (Story) => (
      <div style={{ padding: 'var(--space-3)' }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof Button>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement, args }) => {
    const button = within(canvasElement).getByRole('button', { name: 'Approve' });
    await userEvent.click(button);
    await expect(args.onClick).toHaveBeenCalledTimes(1);
    await expect(button.getBoundingClientRect().height).toBeGreaterThanOrEqual(43.5);
  },
};

export const Primary: Story = { args: { variant: 'primary', children: 'Request changes' } };

export const Ghost: Story = { args: { variant: 'ghost', children: 'Cancel' } };

export const Danger: Story = { args: { variant: 'danger', children: 'Discard draft', icon: 'close' } };

export const WithIcon: Story = { args: { icon: 'external', children: 'Open in the platform' } };

export const Disabled: Story = {
  args: { disabled: true },
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button'));
    await expect(args.onClick).not.toHaveBeenCalled();
  },
};

export const Loading: Story = {
  args: { loading: true, variant: 'primary', children: 'Posting' },
  play: async ({ canvasElement, args }) => {
    const button = within(canvasElement).getByRole('button', { name: 'Posting' });
    await userEvent.click(button);
    await expect(args.onClick).not.toHaveBeenCalled();
    await expect(button).toHaveAttribute('aria-busy', 'true');
  },
};

export const Focused: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.tab();
    await expect(within(canvasElement).getByRole('button')).toHaveFocus();
  },
};

export const LongLabel: Story = {
  args: { children: 'Request changes and notify every reviewer on the billing reconciliation and export teams' },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: '16rem' }}>
        <Story />
      </div>
    ),
  ],
};

export const RightToLeft: Story = {
  args: { children: 'الموافقة على الطلب', icon: 'check' },
  decorators: [
    (Story) => (
      <div dir="rtl">
        <Story />
      </div>
    ),
  ],
};

export const AllVariants: Story = {
  tags: ['snapshot'],
  render: () => (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
      <Button>Default</Button>
      <Button variant="primary">Primary</Button>
      <Button variant="ghost">Ghost</Button>
      <Button variant="danger">Danger</Button>
      <Button disabled>Disabled</Button>
      <Button loading>Loading</Button>
    </div>
  ),
};

export const IconOnly: Story = {
  render: () => (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
      <Tooltip content="Search">
        <IconButton icon="search" label="Search" />
      </Tooltip>
      <IconButton icon="settings" label="Settings" variant="default" />
      <IconButton icon="close" label="Close" variant="danger" />
      <IconButton icon="more" label="More actions" disabled />
      <IconButton icon="check" label="Approving" loading variant="primary" />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const search = within(canvasElement).getByRole('button', { name: 'Search' });
    await userEvent.hover(search);
    await expect(await within(document.body).findByRole('tooltip')).toHaveTextContent('Search');
    await expect(search.getBoundingClientRect().width).toBeGreaterThanOrEqual(43.5);
  },
};
