import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, within } from 'storybook/test';
import { ApiError } from '@prdash/shared';
import { CriteriaPanel } from './CriteriaPanel.js';
import { BROKEN, OVERRIDE_SCOPES, QUIET, fakeCriteriaApi } from './criteria-fixtures.js';

const meta = {
  title: 'Criteria/Criteria panel',
  component: CriteriaPanel,
  parameters: { layout: 'padded', docs: { description: { component: 'Settings → Views and criteria: every criterion by group with its state, version and where it comes from, the platform views locked, the floors, and a note on one that has matched nothing for 30 days. Fictional data.' } } },
  args: { api: fakeCriteriaApi() },
} satisfies Meta<typeof CriteriaPanel>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Listed: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await c.findByRole('listitem', { name: 'Waiting on me' })).toBeInTheDocument();
    await expect(within(c.getByRole('list', { name: 'Views' })).getAllByRole('listitem')).toHaveLength(3);
  },
};

export const LockedPlatformView: Story = {
  play: async ({ canvasElement }) => {
    await expect(within(await within(canvasElement).findByRole('listitem', { name: 'GitHub' })).getByText('Locked, read only')).toBeInTheDocument();
  },
};

export const Floors: Story = {
  play: async ({ canvasElement }) => {
    const floors = within(await within(canvasElement).findByRole('list', { name: 'Floors' }));
    await expect(floors.getAllByText('Locked, read only')).toHaveLength(2);
  },
};

export const MatchesNothing: Story = {
  args: { api: fakeCriteriaApi({ criteria: QUIET }) },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText(/Matches nothing: it last matched on 2026-11-06/)).toBeInTheDocument();
  },
};

export const DoesNotValidate: Story = {
  args: { api: fakeCriteriaApi({ criteria: BROKEN }) },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Turned off, does not validate')).toBeInTheDocument();
  },
};

export const Loading: Story = { args: { api: fakeCriteriaApi({ never: true }) } };

export const Empty: Story = {
  args: { api: fakeCriteriaApi({ criteria: [] }) },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('No criteria yet')).toBeInTheDocument();
  },
};

export const FailedToLoad: Story = {
  args: { api: fakeCriteriaApi({ fail: new ApiError(500, 'internal', 'The service had a problem.') }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await c.findByRole('alert')).toHaveTextContent('Could not load the criteria');
    await userEvent.click(c.getByRole('button', { name: 'Try again' }));
    await expect(await c.findByRole('listitem', { name: 'Waiting on me' })).toBeInTheDocument();
  },
};

export const OpenedFromTheAddress: Story = {
  args: { crit: 'view.custom.small-docs' },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('heading', { name: 'Edit Small docs PRs' })).toBeInTheDocument();
  },
};

export const EditDisabledOnPlatformViewsAndFloors: Story = {
  play: async ({ canvasElement }) => {
    const github = within(await within(canvasElement).findByRole('listitem', { name: 'GitHub' }));
    await expect(github.getByRole('button', { name: 'Edit GitHub' })).toHaveAttribute('aria-disabled', 'true');
    await expect(github.getByRole('button', { name: 'View GitHub' })).toBeEnabled();
  },
};

export const OverridesListed: Story = {
  args: { api: fakeCriteriaApi({ overrideScopes: OVERRIDE_SCOPES }) },
  play: async ({ canvasElement }) => {
    const urgent = within(await within(canvasElement).findByRole('listitem', { name: 'Review waiting past p75' }));
    await expect(urgent.getByText('Overridden at 1 scope')).toBeInTheDocument();
    await expect(urgent.getByRole('button', { name: 'Show Repo gh:github.com/acme/api' })).toBeInTheDocument();
  },
};

export const AtARepository: Story = {
  args: { api: fakeCriteriaApi({ overrideScopes: OVERRIDE_SCOPES, overrideCount: 1 }), scope: { level: 'repo', key: 'gh:github.com/acme/api' } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await c.findByText(/has 1 override of its own/)).toBeInTheDocument();
    await expect(within(c.getByRole('listitem', { name: 'Review waiting past p75' })).getByText('Overridden here')).toBeInTheDocument();
    await expect(within(c.getByRole('listitem', { name: 'Waiting on me' })).getByRole('button', { name: 'Override Waiting on me' })).toBeEnabled();
    await expect(within(c.getByRole('listitem', { name: 'GitHub' })).getByRole('button', { name: 'Override GitHub' })).toHaveAttribute('aria-disabled', 'true');
  },
};

export const ResetAsksFirst: Story = {
  args: { api: fakeCriteriaApi({ overrideScopes: OVERRIDE_SCOPES }), scope: { level: 'repo', key: 'gh:github.com/acme/api' } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(await c.findByRole('button', { name: 'Reset Review waiting past p75 here' }));
    await expect(await within(canvasElement.ownerDocument.body).findByRole('dialog', { name: 'Reset the override' })).toBeInTheDocument();
  },
};
