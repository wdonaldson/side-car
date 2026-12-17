import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';
import { OpenInPlatform } from './OpenInPlatform.js';

const meta = {
  title: 'UI/OpenInPlatform',
  component: OpenInPlatform,
  args: { platform: 'github', href: 'https://github.com/contoso/billing/pull/42' },
  decorators: [
    (Story) => (
      <div style={{ padding: 'var(--space-3)' }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof OpenInPlatform>;
export default meta;
type Story = StoryObj<typeof meta>;

export const GitHub: Story = {
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole('link', { name: 'Open in GitHub' })).toHaveAttribute('target', '_blank');
  },
};

export const AzureDevOps: Story = {
  args: { platform: 'ado', href: 'https://dev.azure.com/acme/web/_git/app/pullrequest/7' },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole('link', { name: 'Open in Azure DevOps' })).toBeVisible();
  },
};

/** For dense rows: the icon alone, the same name for assistive technology and the tooltip. */
export const Compact: Story = {
  args: { compact: true },
  play: async ({ canvasElement }) => {
    const link = within(canvasElement).getByRole('link', { name: 'Open in GitHub' });
    await expect(link.textContent).toBe('');
  },
};
