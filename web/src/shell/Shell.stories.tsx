import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import type { ApiClient, VersionResponse } from '@prdash/shared';
import { ApiError } from '@prdash/shared';
import { Shell } from './Shell.js';

const info: VersionResponse = {
  api: 'v1',
  app: 'prdash',
  version: '0.1.0',
  dataDir: '/home/sample/.review-queue',
  licence: 'MIT',
  sources: [{ id: 'github' }, { id: 'ado' }],
  engines: [{ id: 'claude-cli' }],
};
const api = (version: ApiClient['version'] = () => Promise.resolve(info)): ApiClient => ({ version, dataState: () => Promise.resolve({ phase: 'ready', sources: [], openPrs: 0 }) }) as unknown as ApiClient;

/** Each story starts at an address, the way a bookmark or a link would. */
const at = (hash: string) => () => {
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${hash}`);
};

const meta = {
  title: 'Shell/App',
  component: Shell,
  parameters: { layout: 'fullscreen', docs: { description: { component: 'The real app frame: top navigation, addresses, keyboard basics, About.' } } },
  args: { api: api() },
} satisfies Meta<typeof Shell>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Focus: Story = {
  tags: ['snapshot'],
  beforeEach: at('#tab=focus'),
  parameters: { layoutMode: 'wide' },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getByRole('link', { name: 'Focus' })).toHaveAttribute('aria-current', 'page');
    await expect(c.getByText('Focus arrives soon')).toBeInTheDocument();
  },
};

export const FocusOnPhone: Story = {
  tags: ['snapshot'],
  beforeEach: at('#tab=focus'),
  parameters: { layoutMode: 'narrow' },
};

export const FullQueueSearch: Story = {
  beforeEach: at('#tab=queue&q=billing'),
  parameters: { layoutMode: 'wide' },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getByRole('searchbox')).toHaveValue('billing');
    await expect(await c.findByText('No pull requests match "billing"')).toBeInTheDocument();
  },
};

export const TeamHealthWithBack: Story = {
  beforeEach: at('#tab=health'),
  parameters: { layoutMode: 'medium' },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole('button', { name: 'Back to Focus' })).toBeInTheDocument();
  },
};

export const Settings: Story = {
  beforeEach: at('#tab=settings'),
  parameters: { layoutMode: 'wide' },
};

export const About: Story = {
  tags: ['snapshot'],
  beforeEach: at('#tab=about'),
  parameters: { layoutMode: 'wide' },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await c.findByText('0.1.0')).toBeInTheDocument();
    await expect(c.getByText('/home/sample/.review-queue')).toBeInTheDocument();
    await expect(c.getByText('GitHub')).toBeInTheDocument();
  },
};

export const AboutOnTablet: Story = {
  beforeEach: at('#tab=about'),
  parameters: { layoutMode: 'medium' },
};

export const AboutOnPhone: Story = {
  tags: ['snapshot'],
  beforeEach: at('#tab=about'),
  parameters: { layoutMode: 'narrow' },
};

export const AboutLoading: Story = {
  beforeEach: at('#tab=about'),
  args: { api: api(() => new Promise(() => undefined)) },
  parameters: { layoutMode: 'wide' },
};

export const AboutUnavailable: Story = {
  beforeEach: at('#tab=about'),
  args: { api: api(() => Promise.reject(new ApiError(503, 'unavailable', 'The service did not answer.'))) },
  parameters: { layoutMode: 'wide' },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('alert')).toHaveTextContent('Could not read this install');
  },
};

export const AboutNothingConnected: Story = {
  beforeEach: at('#tab=about'),
  args: { api: api(() => Promise.resolve({ ...info, sources: [], engines: [] })) },
  parameters: { layoutMode: 'wide' },
};

/** The keys overlay opens on `?` and closes on Esc; focus goes back to where it was. */
export const KeyboardShortcuts: Story = {
  beforeEach: at('#tab=focus'),
  parameters: { layoutMode: 'wide' },
  play: async () => {
    await userEvent.keyboard('?');
    const dialog = await within(document.body).findByRole('dialog', { name: 'Keyboard shortcuts' });
    await expect(dialog).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull());
  },
};

export const ThemeMenu: Story = {
  beforeEach: at('#tab=focus'),
  parameters: { layoutMode: 'wide' },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: /^Theme/ }));
    await expect(await within(document.body).findByRole('menu', { name: 'Theme' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
  },
};

const schemaOf = (over: Partial<NonNullable<VersionResponse['schema']>> = {}): NonNullable<VersionResponse['schema']> => ({
  version: 3,
  known: 3,
  state: 'current',
  lastOpenedBy: '0.1.0',
  migrations: [
    { version: 3, section: 'jobs', appliedAt: Date.UTC(2026, 2, 2), appVersion: '0.1.0' },
    { version: 2, section: 'activity', appliedAt: Date.UTC(2026, 1, 20), appVersion: '0.1.0' },
  ],
  ...over,
});

export const SettingsVersionCurrent: Story = {
  args: { api: api(() => Promise.resolve({ ...info, schema: schemaOf() })) },
  beforeEach: at('#tab=settings'),
  parameters: { layoutMode: 'wide' },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await c.findByText('Running version')).toBeInTheDocument();
    await expect(c.getByText('Current')).toBeInTheDocument();
    await expect(c.getByRole('heading', { name: 'Latest database migrations' })).toBeInTheDocument();
  },
};

export const SettingsMigrationsPending: Story = {
  args: { api: api(() => Promise.resolve({ ...info, schema: schemaOf({ version: 2, state: 'migrations-pending' }) })) },
  beforeEach: at('#tab=settings'),
  parameters: { layoutMode: 'narrow' },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Migrations pending')).toBeInTheDocument();
  },
};

export const SettingsDatabaseNewerThanBuild: Story = {
  tags: ['snapshot'],
  args: { api: api(() => Promise.resolve({ ...info, schema: schemaOf({ version: 4, state: 'newer', lastOpenedBy: '2.0.0' }) })) },
  beforeEach: at('#tab=settings'),
  parameters: { layoutMode: 'medium' },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Newer than this build')).toBeInTheDocument();
  },
};

export const AboutWithDatabase: Story = {
  args: { api: api(() => Promise.resolve({ ...info, schema: schemaOf() })) },
  beforeEach: at('#tab=about'),
  parameters: { layoutMode: 'wide' },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByTestId('schema-version')).toHaveTextContent('Schema 3');
  },
};
