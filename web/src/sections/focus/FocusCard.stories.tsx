import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { DRAFT_CARD, HIDDEN_CARD, HOSTILE_CARD, MANY_REASONS_CARD, MENTIONED_CARD, NOW, OWNER_CARD, RAISED_CARD, REQUESTED_CARD, UNKNOWN_CARD, YOURS_CARD, card } from './focus-fixtures.js';
import { FocusCard } from './FocusCard.js';

const meta = {
  title: 'Focus/Card',
  component: FocusCard,
  args: { card: REQUESTED_CARD, now: NOW, onSelect: fn() },
  decorators: [(Story) => <div style={{ maxInlineSize: '48rem' }}><Story /></div>],
  parameters: { layout: 'padded', docs: { description: { component: 'A PR on the Focus screen: why it is here, what is known and not known, the AI state, and the actions. There is no Approve on a card; Review opens the PR.' } } },
} satisfies Meta<typeof FocusCard>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Requested: Story = {
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement);
    await expect(c.getByRole('link', { name: 'Review' })).toHaveAttribute('href', '#review=gh%3Acontoso%2Fbilling-api%23412');
    await expect(c.getByRole('link', { name: 'Open in GitHub' })).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(c.getByText(/Requested by Priya Raman through team Billing/)).toBeInTheDocument();
    await userEvent.click(c.getByRole('button', { name: /Add proration/ }));
    await expect(args.onSelect).toHaveBeenCalledWith('gh:contoso/billing-api#412');
    await expect(c.queryByRole('button', { name: /approve/i })).toBeNull();
    await expect(c.queryByRole('link', { name: /approve/i })).toBeNull();
  },
};

export const RaisedByAutoReview: Story = {
  args: { card: RAISED_CARD },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getByText('AI suggestion, may be wrong')).toBeInTheDocument();
    await expect(c.getByText('AI: 1 high, 2 medium')).toBeInTheDocument();
  },
};

export const CodeOwnerAzureDevOps: Story = { args: { card: OWNER_CARD } };

export const Mentioned: Story = {
  args: { card: MENTIONED_CARD },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getByText(/can you confirm the rounding rule/)).toBeInTheDocument();
    await expect(c.getByRole('button', { name: 'Reply' })).toHaveAttribute('aria-disabled', 'true');
  },
};

export const YourOwn: Story = {
  args: { card: YOURS_CARD },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole('link', { name: 'Open' })).toBeInTheDocument();
  },
};

export const SeveralReasons: Story = {
  args: { card: MANY_REASONS_CARD },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole('list', { name: 'Why this is here' }).children).toHaveLength(4);
  },
};

export const ReasonImpliedByTheFilter: Story = {
  args: { card: MANY_REASONS_CARD, impliedReason: 'owner' },
  play: async ({ canvasElement }) => {
    const reasons = within(canvasElement).getByRole('list', { name: 'Why this is here' });
    await expect(reasons.children).toHaveLength(3);
    await expect(within(reasons).queryByText('Code owner')).toBeNull();
  },
};

/** Every fact the cache lacks says "not known". None of them shows as 0, false or a good state. */
export const UnknownFacts: Story = {
  args: { card: UNKNOWN_CARD },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    for (const text of ['Risk not known', 'Mergeability not known', 'New commits not known', 'Replies not known', 'Approvals needed: not known', 'AI: queued']) await expect(c.getByText(text)).toBeInTheDocument();
    await expect(c.getByText(/Requested by not known, time not known/)).toBeInTheDocument();
    await expect(c.queryByText(/clean/i)).toBeNull();
  },
};

export const DraftWithTheTag: Story = {
  args: { card: DRAFT_CARD },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText('Draft')).toBeInTheDocument();
  },
};

export const HiddenForAnHour: Story = {
  args: { card: HIDDEN_CARD },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText(/Hidden until/)).toBeInTheDocument();
  },
};

export const Selected: Story = {
  args: { selected: true },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole('button', { name: /Add proration/ })).toHaveAttribute('aria-pressed', 'true');
  },
};

export const SnoozeAndNotMeAreNotAvailableYet: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getByRole('button', { name: 'Snooze' })).toHaveAttribute('aria-disabled', 'true');
    await expect(c.getByRole('button', { name: 'Not me' })).toHaveAttribute('aria-disabled', 'true');
    await userEvent.hover(c.getByRole('button', { name: 'Snooze' }));
    await expect(await within(document.body).findByText('Snoozing arrives in a later update.')).toBeInTheDocument();
  },
};

export const SnoozeAndNotMeAvailable: Story = {
  args: { onSnooze: fn(), onNotMe: fn() },
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Snooze' }));
    await expect(args.onSnooze).toHaveBeenCalledWith('gh:contoso/billing-api#412');
  },
};

/** Untrusted text is shown as text, and cut. */
export const HostileText: Story = {
  args: { card: HOSTILE_CARD },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector('img, script, b')).toBeNull();
    await expect(within(canvasElement).getByText(/<script>/)).toBeInTheDocument();
  },
};

export const AiNotRun: Story = { args: { card: card({ ai: { state: 'not-run' } }) } };
export const AiReviewing: Story = { args: { card: card({ ai: { state: 'reviewing' } }) } };
