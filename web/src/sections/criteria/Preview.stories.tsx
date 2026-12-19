import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, within } from 'storybook/test';
import { ApiError, type CriteriaPreviewResponse } from '@prdash/shared';
import { Editor } from './Editor.js';
import { FLOORS, PREVIEW, SMALL_DOCS, fakeCriteriaApi } from './criteria-fixtures.js';
import { Preview } from './Preview.js';

const draft = { ...SMALL_DOCS, when: { fact: 'size.linesChanged', op: 'lte', value: 80 } };
const never = () => new Promise<CriteriaPreviewResponse>(() => undefined);

const meta = {
  title: 'Criteria/Preview',
  component: Preview,
  parameters: { layout: 'padded', docs: { description: { component: 'The live preview beside the criteria editor: the draft judged over the queue, who would join and leave, how many could not be judged (never counted as a miss), and each PR\'s trace as text. Fictional data.' } } },
  args: { api: fakeCriteriaApi(), draft, changed: true, wait: 0 },
} satisfies Meta<typeof Preview>;
export default meta;
type Story = StoryObj<typeof meta>;

export const WhoWouldJoinAndLeave: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await c.findByText(/Matches 6 of 14 PRs, it was 5/)).toBeInTheDocument();
    await expect(c.getByRole('region', { name: 'Would join' })).toBeInTheDocument();
    await expect(c.getByRole('region', { name: 'Would leave' })).toBeInTheDocument();
  },
};

export const ATraceOpened: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click(await c.findByText('Why, for acme/api#412'));
    await expect(await c.findAllByText(/Changed lines is at most 80/)).not.toHaveLength(0);
  },
};

export const NothingChangedYet: Story = {
  args: { changed: false },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText('Change a condition to see who would join or leave.')).toBeInTheDocument();
  },
};

export const WaitingForAValue: Story = {
  args: { draft: undefined },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText('Fill in every value to see the preview.')).toBeInTheDocument();
  },
};

export const Updating: Story = {
  args: { api: fakeCriteriaApi({ preview: never }) },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Updating the preview…')).toBeInTheDocument();
  },
};

export const NoOneMoves: Story = {
  args: { api: fakeCriteriaApi({ preview: () => ({ ...PREVIEW, was: 6, joined: 0, left: 0, joins: [], leaves: [], unknown: 0 }) }) },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Nobody would join or leave.')).toBeInTheDocument();
  },
};

export const SomePRsUnknown: Story = {
  args: { api: fakeCriteriaApi({ preview: () => ({ ...PREVIEW, unknown: 5, matching: 0, was: 0, joined: 0, left: 0, joins: [], leaves: [] }) }) },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText(/5 PRs could not be judged/)).toBeInTheDocument();
  },
};

export const ALongListIsCut: Story = {
  args: { api: fakeCriteriaApi({ preview: () => ({ ...PREVIEW, joined: 63 }) }) },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Showing the 2 best ranked of 63.')).toBeInTheDocument();
  },
};

export const NotValidYet: Story = {
  args: { api: fakeCriteriaApi({ preview: () => ({ ok: false, reason: 'invalid', issues: [{ criterionId: SMALL_DOCS.id, path: 'when', message: 'a fast-path criterion may not use the ai fact "ai.state"', floor: 'ai-quarantine' }] }) }) },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('The preview waits until the criterion is valid.')).toBeInTheDocument();
  },
};

export const CouldNotRead: Story = {
  args: { api: fakeCriteriaApi({ failPreview: new ApiError(500, 'internal', 'The queue could not be read.') }) },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('alert')).toHaveTextContent('The preview could not be read.');
  },
};

export const NoOpenPRs: Story = {
  args: { api: fakeCriteriaApi({ preview: () => ({ ...PREVIEW, considered: 0, was: 0, matching: 0, unknown: 0, joined: 0, left: 0, joins: [], leaves: [] }) }) },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('There are no open PRs in your queue to judge.')).toBeInTheDocument();
  },
};

/** In the editor: the form and the preview side by side where there is room, the preview below the form where there is not. */
export const InTheEditor: Story = {
  render: () => <Editor api={fakeCriteriaApi({ latest: { 'view.custom.small-docs': 4 } })} id="view.custom.small-docs" floors={FLOORS} onClose={() => undefined} previewWait={0} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const first = within(await c.findByRole('group', { name: 'Condition 1' }));
    await userEvent.clear(first.getByLabelText('Number (lines)'));
    await userEvent.type(first.getByLabelText('Number (lines)'), '80');
    await expect(await c.findByText(/Matches 6 of 14 PRs/)).toBeInTheDocument();
  },
};
