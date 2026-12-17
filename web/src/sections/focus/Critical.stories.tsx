import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { CRITICAL_ALERT, CRITICAL_OWN, CRITICAL_PR, CRITICAL_UNKNOWN_DRAFT } from './focus-fixtures.js';
import { Critical } from './Critical.js';

const meta = {
  title: 'Focus/Critical',
  component: Critical,
  args: { items: [CRITICAL_PR, CRITICAL_OWN, CRITICAL_ALERT], warn: false, warnAt: 5, onHide: fn() },
  parameters: { layout: 'padded', docs: { description: { component: 'Critical: one compact row per item, every item shown, nothing moving. Switch the viewport toolbar to 390 for the wrapped rows.' } } },
} satisfies Meta<typeof Critical>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Rows: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getAllByRole('listitem')).toHaveLength(3);
    await expect(c.getByRole('link', { name: 'Review now' })).toHaveAttribute('href', '#review=gh%3Acontoso%2Fbilling-api%23412');
    await expect(c.getByRole('link', { name: 'Open' })).toBeInTheDocument();
    await expect(c.getByRole('link', { name: 'Renew PAT' })).toHaveAttribute('href', '#tab=settings&panel=credentials');
    await expect(c.getAllByRole('link', { name: 'Open in GitHub' })[0]).toHaveAttribute('target', '_blank');
  },
};

export const HideForAnHour: Story = {
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getAllByRole('button', { name: 'Hide for 1 hour' })[0] as HTMLElement);
    await expect(args.onHide).toHaveBeenCalledWith('pr:gh:contoso/billing-api#412');
  },
};

export const Empty: Story = {
  args: { items: [] },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector('.focus-critical')).toBeNull();
  },
};

export const OnlyACredential: Story = { args: { items: [CRITICAL_ALERT] } };

export const UnknownFactsAndADraft: Story = {
  args: { items: [CRITICAL_UNKNOWN_DRAFT] },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getByText('Draft')).toBeInTheDocument();
    await expect(c.getByText(/Waiting past the limit: unknown/)).toBeInTheDocument();
  },
};

export const AboveTheWarning: Story = {
  args: { items: [CRITICAL_PR, CRITICAL_OWN, CRITICAL_ALERT, CRITICAL_UNKNOWN_DRAFT], warn: true, warnAt: 3 },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getByRole('status')).toHaveTextContent('4 items are critical, more than the 3 you set');
    await expect(c.getByRole('link', { name: 'Change what counts as critical' })).toHaveAttribute('href', '#tab=settings&scope=global&stab=focus');
    await expect(c.getAllByRole('listitem')).toHaveLength(4);
  },
};
