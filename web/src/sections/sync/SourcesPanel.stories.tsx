import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, within } from 'storybook/test';
import { ApiError, type ApiClient } from '@prdash/shared';
import { SourcesPanel } from './SourcesPanel.js';
import { ADO_SOURCE, GITHUB_SOURCE, NOW, UNREACHABLE_SOURCE, fakeSourcesApi, withExclusion } from './sources-fixtures.js';

const ORG = 'gh:github.com/contoso';
const REPO = 'gh:github.com/contoso/web-app';

const meta = {
  title: 'Sync/Sources panel',
  component: SourcesPanel,
  parameters: { layout: 'padded', docs: { description: { component: 'Settings → Sources: the connected sources with a platform badge, the add flow, the discovered tree and the access state of each node. Fictional data.' } } },
  args: { api: fakeSourcesApi(), now: () => NOW },
} satisfies Meta<typeof SourcesPanel>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Connected: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await c.findByRole('listitem', { name: 'github.com' })).toBeInTheDocument();
    await expect(c.getByRole('listitem', { name: 'contoso' })).toBeInTheDocument();
  },
};

export const AccessStates: Story = {
  args: { api: fakeSourcesApi({ sources: [GITHUB_SOURCE, ADO_SOURCE, UNREACHABLE_SOURCE, { ...ADO_SOURCE, id: 'ado:dev.azure.com/acme', displayName: 'acme', access: 'sso-required' }] }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await c.findByText('Unreachable')).toBeInTheDocument();
    await expect(c.getAllByText('Needs SSO authorisation').length).toBeGreaterThan(0);
    await expect(c.getAllByText('SSO required').length).toBeGreaterThan(0);
    await expect(c.getAllByText('No access').length).toBeGreaterThan(0);
  },
};

export const Empty: Story = {
  args: { api: fakeSourcesApi({ sources: [] }) },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('No source is connected yet')).toBeInTheDocument();
  },
};

export const Loading: Story = {
  args: { api: { ...fakeSourcesApi(), sources: () => new Promise(() => undefined) } as unknown as ApiClient },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Loading sources')).toBeInTheDocument();
  },
};

export const LoadFailed: Story = {
  args: { api: fakeSourcesApi({ failList: true }) },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('alert')).toHaveTextContent('Could not load your sources');
  },
};

export const AddFlow: Story = {
  args: { api: fakeSourcesApi({ sources: [] }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(await c.findByRole('button', { name: 'Add a source' }));
    await userEvent.selectOptions(c.getByRole('combobox', { name: 'Edition' }), 'ghes');
    await expect(c.getByLabelText('Host address')).toBeInTheDocument();
  },
};

export const AddFlowAzureDevOps: Story = {
  args: { api: fakeSourcesApi({ sources: [] }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(await c.findByRole('button', { name: 'Add a source' }));
    await userEvent.selectOptions(c.getByRole('combobox', { name: 'Platform' }), 'ado');
    await expect(c.getByLabelText('Organisation address')).toBeInTheDocument();
  },
};

export const AddRefused: Story = {
  args: { api: fakeSourcesApi({ sources: [], failAdd: new ApiError(422, 'credential-rejected', 'The platform did not accept this credential. It may have expired or been revoked: check it in Settings.') }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(await c.findByRole('button', { name: 'Add a source' }));
    await userEvent.click(c.getByRole('button', { name: 'Connect' }));
    await expect(await c.findByRole('alert')).toHaveTextContent('did not accept this credential');
  },
};

export const ConfirmRemove: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(await c.findByRole('button', { name: 'Remove github.com' }));
    await expect(c.getByRole('group', { name: 'Remove github.com' })).toBeInTheDocument();
  },
};

export const RediscoverFailed: Story = {
  args: { api: fakeSourcesApi({ failRediscover: new ApiError(502, 'unreachable', 'The host could not be reached. The app keeps working from its cache and tries again on the next sync.') }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(await c.findByRole('button', { name: 'Rediscover github.com' }));
    await expect(await c.findByRole('alert')).toHaveTextContent('could not be reached');
  },
};

export const ExcludedRepo: Story = {
  args: { api: fakeSourcesApi({ sources: [withExclusion(GITHUB_SOURCE, REPO, true), ADO_SOURCE] }) },
  play: async ({ canvasElement }) => {
    const c = within(await within(canvasElement).findByRole('listitem', { name: 'github.com' }));
    await expect(await c.findByRole('button', { name: 'Include web-app' })).toHaveAttribute('aria-pressed', 'true');
    await expect(c.getByText('Excluded')).toBeInTheDocument();
    await expect(c.getByRole('button', { name: 'Exclude billing-api' })).toBeInTheDocument();
  },
};

export const ExcludedByOrganisation: Story = {
  args: { api: fakeSourcesApi({ sources: [withExclusion(GITHUB_SOURCE, ORG, true), ADO_SOURCE] }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect((await c.findAllByText('Excluded by contoso')).length).toBe(3);
    await expect(c.getByRole('button', { name: 'Include contoso' })).toBeInTheDocument();
  },
};

export const IncludedAgainHere: Story = {
  args: {
    api: fakeSourcesApi({
      sources: [{ ...withExclusion(GITHUB_SOURCE, ORG, true), nodes: withExclusion(GITHUB_SOURCE, ORG, true).nodes.map((n) => (n.key === REPO ? { ...n, exclusion: { excluded: false, own: true } } : n)) }, ADO_SOURCE],
    }),
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await c.findByText('Included here')).toBeInTheDocument();
    await expect(c.getByRole('button', { name: 'Exclude web-app' })).toHaveAttribute('aria-pressed', 'false');
  },
};

export const ToggleExclusion: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(await c.findByRole('button', { name: 'Exclude web-app' }));
    await expect(await c.findByRole('button', { name: 'Include web-app' })).toBeInTheDocument();
    await userEvent.click(c.getByRole('button', { name: 'Include web-app' }));
    await expect(await c.findByRole('button', { name: 'Exclude web-app' })).toBeInTheDocument();
  },
};

export const ExcludeRefused: Story = {
  args: { api: fakeSourcesApi({ failExclude: new ApiError(502, 'unreachable', 'The service could not save that. Nothing was changed.') }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(await c.findByRole('button', { name: 'Exclude web-app' }));
    await expect(await c.findByRole('alert')).toHaveTextContent('could not save that');
  },
};
