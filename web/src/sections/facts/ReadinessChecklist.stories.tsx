import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, within } from 'storybook/test';
import { ReadinessChecklist } from './ReadinessChecklist.js';
import { APPROVALS_SHORT, CHECK_FAILING, DRAFT, GATING_AND_NOT, LONG_NAMES, READY, RULES_NOT_READ, RULES_UNREADABLE, THREADS_AND_CONFLICT, WAITING } from './readiness-fixtures.js';

const meta = {
  title: 'Facts/Merge readiness checklist',
  component: ReadinessChecklist,
  parameters: {
    layout: 'padded',
    docs: { description: { component: 'Merge readiness (F05): the server\'s answer for a PR as a collapsed section, one word and the first thing in the way, then the lines. State is an icon and a word. What is not known says so, with why: never met, never zero.' } },
  },
  args: { readiness: READY, defaultOpen: true },
} satisfies Meta<typeof ReadinessChecklist>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Ready: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getByText('ready')).toBeInTheDocument();
    await expect(c.getByRole('group', { name: 'Optional (does not change the result)' })).toBeInTheDocument();
  },
};

export const Collapsed: Story = {
  args: { readiness: CHECK_FAILING, defaultOpen: false },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getByText('Required checks: 1 of 2 required failed')).toBeInTheDocument();
    await userEvent.click(c.getByText('Merge readiness'));
    await expect(c.getByRole('group', { name: 'Required' })).toBeVisible();
  },
};

export const ChecksFailing: Story = { args: { readiness: CHECK_FAILING } };
export const ChecksRunning: Story = { args: { readiness: WAITING } };
export const ApprovalsShort: Story = { args: { readiness: APPROVALS_SHORT } };
export const ThreadsAndConflict: Story = { args: { readiness: THREADS_AND_CONFLICT } };
export const Draft: Story = { args: { readiness: DRAFT } };
export const GatingAndNot: Story = { args: { readiness: GATING_AND_NOT } };
export const LongNames: Story = { args: { readiness: LONG_NAMES } };

export const RulesUnreadable: Story = {
  args: { readiness: RULES_UNREADABLE },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(canvasElement.querySelector('.readiness__verdict')).toHaveTextContent('not known');
    await expect(c.getByRole('group', { name: 'Required status not known' })).toBeInTheDocument();
    await expect(c.getByText(/accountable human not known yet/)).toBeInTheDocument();
  },
};

export const RulesNotReadYet: Story = { args: { readiness: RULES_NOT_READ } };

export const NoReadiness: Story = {
  args: { readiness: undefined },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText('Merge readiness is not known: the server has not given it for this PR.')).toBeInTheDocument();
  },
};

export const Phone: Story = {
  args: { readiness: APPROVALS_SHORT },
  globals: { viewport: { value: 'phone', isRotated: false } },
};
