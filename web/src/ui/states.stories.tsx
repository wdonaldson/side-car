import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { Button } from './Button.js';
import { EmptyState, ErrorState, LoadingRows } from './states.js';

const retry = fn();

const meta = {
  title: 'UI/States',
  component: ErrorState,
  args: { title: 'Could not load pull requests' },
  beforeEach: () => {
    retry.mockClear();
  },
  decorators: [
    (Story) => (
      <div style={{ padding: 'var(--space-3)', maxInlineSize: '40rem' }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ErrorState>;
export default meta;
type Story = StoryObj<typeof meta>;

export const LoadFailed: Story = {
  args: { hint: 'GitHub answered with an error. Nothing was changed. Try again in a moment.' },
  render: (args) => (
    <ErrorState {...args}>
      <Button variant="primary" icon="spinner" onClick={retry}>
        Retry
      </Button>
    </ErrorState>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getByRole('alert')).toHaveTextContent('Could not load pull requests');
    await userEvent.click(c.getByRole('button', { name: 'Retry' }));
    await expect(retry).toHaveBeenCalledTimes(1);
  },
};

export const Offline: Story = {
  args: { tone: 'warning', title: 'You are offline', hint: 'Showing the list from 14 minutes ago. Actions that post to a platform are paused.' },
  render: (args) => (
    <ErrorState {...args}>
      <Button onClick={retry}>Check again</Button>
    </ErrorState>
  ),
};

export const RateLimited: Story = {
  args: { tone: 'warning', title: 'GitHub rate limit reached', hint: 'Syncing resumes at 10:42. The list below may be out of date.' },
};

export const CredentialExpired: Story = {
  args: { title: 'The Azure DevOps token for contoso-eng expired', hint: 'Renew it to see new pull requests. Existing ones stay as they were.' },
  render: (args) => (
    <ErrorState {...args}>
      <Button variant="primary">Renew token</Button>
      <Button>Open settings</Button>
    </ErrorState>
  ),
};

export const PartialLoad: Story = {
  args: { tone: 'warning', title: '2 of 3 sources loaded', hint: 'Azure DevOps (contoso-ops) did not answer. Its pull requests are missing from this list.' },
  render: (args) => (
    <ErrorState {...args}>
      <Button onClick={retry}>Retry contoso-ops</Button>
    </ErrorState>
  ),
};

export const LongText: Story = {
  args: {
    title: 'Could not load the pull request thread for the reconciliation-service-with-a-very-long-repository-name',
    hint: 'ThisIsOneUnbrokenIdentifierThatHasNoSpacesAtAllAndIsMuchLongerThanAnyPhoneScreenCouldHoldWithoutWrappingIt',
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
  args: { title: 'تعذر تحميل طلبات السحب', hint: 'لم يتم تغيير أي شيء. حاول مرة أخرى بعد قليل.' },
  render: (args) => (
    <ErrorState {...args}>
      <Button variant="primary">إعادة المحاولة</Button>
    </ErrorState>
  ),
};

export const Loading: StoryObj = { render: () => <LoadingRows count={3} label="Loading pull requests" /> };

export const Empty: StoryObj = {
  render: () => (
    <EmptyState title="Nothing waits on you" hint="Every pull request is handled or waiting on someone else.">
      <Button>Show all open pull requests</Button>
    </EmptyState>
  ),
};

/** Loading, empty and every error variant together, for the visual snapshots. */
export const AllStates: StoryObj = {
  tags: ['snapshot'],
  render: () => (
    <div style={{ display: 'grid', gap: 'var(--space-3)' }}>
      <LoadingRows count={2} label="Loading pull requests" />
      <EmptyState title="Nothing waits on you" hint="Every pull request is handled." />
      <ErrorState title="Could not load pull requests" hint="Nothing was changed. Try again in a moment.">
        <Button variant="primary">Retry</Button>
      </ErrorState>
      <ErrorState tone="warning" title="You are offline" hint="Showing the list from 14 minutes ago." />
    </div>
  ),
};
