import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, within } from 'storybook/test';
import { ApiError, type ApiClient } from '@prdash/shared';
import { IdentityPanel } from './IdentityPanel.js';
import { APART, LIMITED, LINKED, NONE, SUGGESTED, fakeIdentityApi } from './identity-fixtures.js';

const meta = {
  title: 'Directory/Identity panel',
  component: IdentityPanel,
  parameters: { layout: 'padded', docs: { description: { component: 'Settings → Identity: who you are on each source, which accounts are the same person, suggested links, link and unlink, and what degrades when a credential cannot read groups.' } } },
  args: { api: fakeIdentityApi() },
} satisfies Meta<typeof IdentityPanel>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Linked: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await c.findByRole('listitem', { name: 'Priya Raman' })).toBeInTheDocument();
    await expect(c.getByRole('button', { name: 'Unlink priya-raman on github.com' })).toBeInTheDocument();
  },
};

export const Apart: Story = {
  args: { api: fakeIdentityApi({ directory: APART }) },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('No account is linked to another yet.')).toBeInTheDocument();
  },
};

export const Suggested: Story = {
  args: { api: fakeIdentityApi({ directory: SUGGESTED }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(await c.findByRole('button', { name: /^Link jun-takeda/ }));
    await expect(await c.findByText('No other accounts look like the same person.')).toBeInTheDocument();
  },
};

export const CannotReadGroups: Story = {
  args: { api: fakeIdentityApi({ directory: LIMITED }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await c.findByRole('group', { name: 'What degrades on github.com' })).toBeInTheDocument();
  },
};

export const LinkYourself: Story = {
  args: { api: fakeIdentityApi({ directory: APART }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const form = within(await c.findByRole('form', { name: 'Link two accounts' }));
    await userEvent.selectOptions(form.getByRole('combobox', { name: 'First account' }), 'priya-raman on github.com');
    await userEvent.selectOptions(form.getByRole('combobox', { name: 'Second account' }), 'priya.raman@contoso.example on contoso');
    await userEvent.click(form.getByRole('button', { name: 'Link these accounts' }));
    await expect(await c.findByRole('listitem', { name: 'Priya Raman' })).toBeInTheDocument();
  },
};

export const LinkRefused: Story = {
  args: { api: fakeIdentityApi({ directory: APART, failWrite: new ApiError(422, 'not-a-person', 'Only accounts of a person can be linked: a service or bot account is never one.') }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const form = within(await c.findByRole('form', { name: 'Link two accounts' }));
    await userEvent.selectOptions(form.getByRole('combobox', { name: 'First account' }), 'priya-raman on github.com');
    await userEvent.selectOptions(form.getByRole('combobox', { name: 'Second account' }), 'priya.raman@contoso.example on contoso');
    await userEvent.click(form.getByRole('button', { name: 'Link these accounts' }));
    await expect(await form.findByRole('alert')).toHaveTextContent('service or bot');
  },
};

export const Empty: Story = {
  args: { api: fakeIdentityApi({ directory: NONE }) },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('No source is connected yet')).toBeInTheDocument();
  },
};

export const Loading: Story = {
  args: { api: { ...fakeIdentityApi(), directory: () => new Promise(() => undefined) } as unknown as ApiClient },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Loading your accounts')).toBeInTheDocument();
  },
};

export const LoadFailed: Story = {
  args: { api: fakeIdentityApi({ directory: LINKED, failRead: true }) },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('alert')).toHaveTextContent('Could not load your accounts');
  },
};
