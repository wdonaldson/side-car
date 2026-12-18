import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, within } from 'storybook/test';
import { ACTIONS_ARRIVE_WITH } from '@prdash/shared';
import { ActionColumn } from './ActionColumn.js';

const meta = {
  title: 'Actions/Action column',
  component: ActionColumn,
  parameters: {
    layout: 'padded',
    docs: { description: { component: 'The action column\'s buttons (F05). In v0.1 each is disabled with one reason: visible, focusable so the reason can be read, never operable. A click or a tap shows the reason; nothing is sent.' } },
  },
  args: { author: { kind: 'human', name: 'priya-raman' } },
} satisfies Meta<typeof ActionColumn>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Buttons: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    for (const name of ['Review', 'Approve', 'Request changes', 'Merge when ready', 'Snooze', 'Reassign']) {
      await expect(c.getByRole('button', { name })).toHaveAttribute('aria-disabled', 'true');
    }
    await userEvent.click(c.getByRole('button', { name: 'Approve' }));
    await expect(await within(document.body).findByRole('tooltip')).toHaveTextContent(ACTIONS_ARRIVE_WITH);
  },
};

/** A draft changes nothing in the column: the controls do not move when M2 enables them. */
export const Draft: Story = {};

export const AgentPrWithoutAnOwner: Story = {
  args: { author: { kind: 'agent', agent: 'build-bot' } },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole('button', { name: 'Assign owner' })).toBeInTheDocument();
  },
};

export const AgentPrWithAnOwner: Story = {
  args: { author: { kind: 'agent', agent: 'build-bot', directedBy: 'sam-okafor' } },
};

export const ReasonShown: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.tab();
    await expect(await within(document.body).findByRole('tooltip')).toHaveTextContent(ACTIONS_ARRIVE_WITH);
    await expect(within(canvasElement).getByRole('button', { name: 'Review' })).toHaveFocus();
  },
};

export const Phone: Story = {
  globals: { viewport: { value: 'phone', isRotated: false } },
};
