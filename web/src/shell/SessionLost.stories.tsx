import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';
import { SessionLost } from './app/SessionLost.js';
import './app/app.css';

const meta = {
  title: 'Shell/SessionLost',
  component: SessionLost,
  parameters: { docs: { description: { component: 'The one message when this page is no longer signed in (F18 AC-F18-8.14): the app was restarted, or another copy replaced the cookie. No Try again: reading again cannot help. The screens below keep what they drew.' } } },
} satisfies Meta<typeof SessionLost>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Lost: Story = {
  play: async ({ canvasElement }) => {
    const alert = within(canvasElement).getByRole('alert');
    await expect(alert).toHaveTextContent('This page is no longer signed in to PR Review Dash.');
    await expect(within(canvasElement).queryByRole('button')).toBeNull();
  },
};
