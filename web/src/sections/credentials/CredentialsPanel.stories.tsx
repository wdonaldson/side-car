import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, within } from 'storybook/test';
import { ApiError } from '@prdash/shared';
import { CredentialsPanel } from './CredentialsPanel.js';
import { ADO_KEYCHAIN, EXPIRED, GH_LOGIN, GITHUB_FILE, GIT_KEY, NOW, TEST_OK, TEST_RATE_LIMITED, TEST_REJECTED, fakeCredentialsApi } from './credentials-fixtures.js';

const meta = {
  title: 'Credentials/Credentials panel',
  component: CredentialsPanel,
  parameters: { layout: 'padded', docs: { description: { component: 'Settings → Credentials: where each token is kept (never the token), whose account it is, what the last test said, when it expires, Test and Remove, and the add flow. No field takes a secret. Fictional data.' } } },
  args: { api: fakeCredentialsApi(), now: () => NOW },
} satisfies Meta<typeof CredentialsPanel>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Overview: Story = {
  args: { api: fakeCredentialsApi({ credentials: [GITHUB_FILE, GH_LOGIN, ADO_KEYCHAIN, GIT_KEY, EXPIRED] }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await c.findByRole('listitem', { name: 'Contoso token file' })).toBeInTheDocument();
    await expect(c.getByRole('listitem', { name: 'gh login' })).toBeInTheDocument();
    await expect(c.getByText('Not tested yet')).toBeInTheDocument();
  },
};

export const Empty: Story = {
  args: { api: fakeCredentialsApi({ credentials: [] }) },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('No credential is set up yet')).toBeInTheDocument();
  },
};

export const CouldNotLoad: Story = {
  args: { api: fakeCredentialsApi({ failList: true }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await c.findByRole('alert')).toHaveTextContent('The service did not answer.');
    await userEvent.click(c.getByRole('button', { name: 'Try again' }));
    await expect(await c.findByRole('listitem', { name: 'Contoso token file' })).toBeInTheDocument();
  },
};

export const ExpiryAndPermissions: Story = {
  args: { api: fakeCredentialsApi({ credentials: [ADO_KEYCHAIN, GIT_KEY, EXPIRED] }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await c.findByText('Expires in 6 days (2026-12-23)')).toBeInTheDocument();
    await expect(c.getByText('Expired on 2026-12-14')).toBeInTheDocument();
    await expect(c.getByRole('note')).toHaveTextContent('Others in your group can read this file (mode 0640).');
  },
};

export const AddTokenFile: Story = {
  args: { api: fakeCredentialsApi({ credentials: [] }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(await c.findByRole('button', { name: 'Add a credential' }));
    const form = within(c.getByRole('form', { name: 'Add a credential' }));
    await userEvent.type(form.getByLabelText('Path to the token file'), '~/.config/prdash/github-token');
    await expect(form.getByText(/Never paste a token into any of these fields/)).toBeInTheDocument();
  },
};

export const AddCommandLineLogin: Story = {
  args: { api: fakeCredentialsApi({ credentials: [] }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(await c.findByRole('button', { name: 'Add a credential' }));
    const form = within(c.getByRole('form', { name: 'Add a credential' }));
    await userEvent.selectOptions(form.getByRole('combobox', { name: 'Where the token is kept' }), 'cli-login');
    await expect(form.getByLabelText('Host (optional)')).toBeInTheDocument();
  },
};

export const AddGitSshKey: Story = {
  args: { api: fakeCredentialsApi({ credentials: [GITHUB_FILE] }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(await c.findByRole('button', { name: 'Add a credential' }));
    const form = within(c.getByRole('form', { name: 'Add a credential' }));
    await userEvent.selectOptions(form.getByRole('combobox', { name: 'What it is for' }), 'git');
    await userEvent.selectOptions(form.getByRole('combobox', { name: 'Where the token is kept' }), 'ssh-key');
    await expect(form.getByLabelText('Path to the key file')).toBeInTheDocument();
  },
};

export const APastedTokenIsRefused: Story = {
  args: { api: fakeCredentialsApi({ credentials: [], failCreate: new ApiError(422, 'looks-like-secret', 'That looks like a secret. Name where it is kept instead.') }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(await c.findByRole('button', { name: 'Add a credential' }));
    const form = within(c.getByRole('form', { name: 'Add a credential' }));
    await userEvent.type(form.getByLabelText('Path to the token file'), `ghp_${'x9Y8'.repeat(9)}`);
    await userEvent.click(form.getByRole('button', { name: /^Add this/ }));
    await expect(await form.findByRole('alert')).toHaveTextContent('That looks like a secret. Name where it is kept instead.');
    await expect(form.getByLabelText('Path to the token file')).toHaveValue('');
  },
};

export const TestPassed: Story = {
  args: { api: fakeCredentialsApi({ credentials: [GITHUB_FILE], test: TEST_OK }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(await c.findByRole('button', { name: 'Test Contoso token file' }));
    await expect(await c.findByText('Git can read contoso/web-app.')).toBeInTheDocument();
  },
};

export const TestFailed: Story = {
  args: { api: fakeCredentialsApi({ credentials: [GITHUB_FILE], test: TEST_REJECTED }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(await c.findByRole('button', { name: 'Test Contoso token file' }));
    await expect(await c.findByText('The platform rejected this credential.')).toBeInTheDocument();
  },
};

export const TestRateLimited: Story = {
  args: { api: fakeCredentialsApi({ credentials: [GITHUB_FILE], test: TEST_RATE_LIMITED }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(await c.findByRole('button', { name: 'Test Contoso token file' }));
    await expect(await c.findByText(/The platform is limiting requests/)).toBeInTheDocument();
  },
};

export const TestGitNotRun: Story = {
  args: { api: fakeCredentialsApi({ credentials: [GITHUB_FILE], test: { ...TEST_OK, checks: [...TEST_OK.checks.slice(0, 3), { id: 'git', ok: true, phrase: 'No repository has been found to read with git yet.', skipped: true }] } }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(await c.findByRole('button', { name: 'Test Contoso token file' }));
    await expect(await c.findByText('Not tested.')).toBeInTheDocument();
  },
};

export const ConfirmRemove: Story = {
  args: { api: fakeCredentialsApi({ credentials: [GITHUB_FILE] }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(await c.findByRole('button', { name: 'Remove Contoso token file' }));
    await expect(await within(document.body).findByRole('dialog', { name: 'Remove Contoso token file?' })).toBeInTheDocument();
  },
};
