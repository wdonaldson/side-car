import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, within } from 'storybook/test';
import { ApiError } from '@prdash/shared';
import { FACTS, SMALL_DOCS, fakeCriteriaApi } from './criteria-fixtures.js';
import { History } from './History.js';

const SMALL = 'view.custom.small-docs';

const meta = {
  title: 'Criteria/History',
  component: History,
  parameters: { layout: 'padded', docs: { description: { component: 'The history of one criterion: every version with what was done, by whom and when; an old version read beside the current one with each difference said in words; Restore as a new latest version. Fictional data.' } } },
  args: { api: fakeCriteriaApi({ latest: { [SMALL]: 4 } }), id: SMALL, facts: FACTS.facts, current: SMALL_DOCS, latest: 4, locked: false, dirty: false, onRestored: () => undefined },
} satisfies Meta<typeof History>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Closed: Story = {
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole('button', { name: 'Show history' })).toBeInTheDocument();
  },
};

export const Versions: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(c.getByRole('button', { name: 'Show history' }));
    await expect(await c.findByRole('list', { name: 'Versions, newest first' })).toBeInTheDocument();
    await expect(c.getByRole('button', { name: 'Restore version 4' })).toHaveAttribute('aria-disabled', 'true');
  },
};

export const AnOldVersionBesideTheCurrent: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(c.getByRole('button', { name: 'Show history' }));
    await userEvent.click(await c.findByRole('button', { name: 'Open version 2' }));
    await expect(await c.findByRole('group', { name: 'Version 2 compared with the current version' })).toBeInTheDocument();
  },
};

export const Restored: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(c.getByRole('button', { name: 'Show history' }));
    await userEvent.click(await c.findByRole('button', { name: 'Restore version 2' }));
    await expect(await c.findByText(/Restored version 2 as version 5/)).toBeInTheDocument();
  },
};

export const RestoreRefused: Story = {
  args: { api: fakeCriteriaApi({ latest: { [SMALL]: 4 }, refuseRestore: () => [{ criterionId: SMALL, path: 'when', message: 'size.legacy is not in the fact catalogue' }] }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(c.getByRole('button', { name: 'Show history' }));
    await userEvent.click(await c.findByRole('button', { name: 'Restore version 1' }));
    await expect(await c.findByRole('alert')).toHaveTextContent('Not restored.');
  },
};

export const ConfirmBeforeDroppingEdits: Story = {
  args: { dirty: true },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(c.getByRole('button', { name: 'Show history' }));
    await userEvent.click(await c.findByRole('button', { name: 'Restore version 2' }));
    await expect(await within(canvasElement.ownerDocument.body).findByRole('dialog')).toBeInTheDocument();
  },
};

export const PlatformView: Story = {
  args: { locked: true },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(c.getByRole('button', { name: 'Show history' }));
    await expect(await c.findByRole('button', { name: 'Restore version 2' })).toHaveAttribute('aria-disabled', 'true');
  },
};

export const NoSavedVersion: Story = {
  args: { api: fakeCriteriaApi({ latest: {} }), latest: 0 },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(c.getByRole('button', { name: 'Show history' }));
    await expect(await c.findByText(/There is no saved version yet/)).toBeInTheDocument();
  },
};

export const CouldNotRead: Story = {
  args: { api: fakeCriteriaApi({ latest: { [SMALL]: 4 }, failHistory: new ApiError(500, 'internal', 'The history store is busy.') }) },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(c.getByRole('button', { name: 'Show history' }));
    await expect(await c.findByRole('alert')).toHaveTextContent('The history could not be read.');
  },
};
