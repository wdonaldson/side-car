import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, within } from 'storybook/test';
import { ApiError } from '@prdash/shared';
import { Editor } from './Editor.js';
import { FLOORS, SMALL_DOCS, fakeCriteriaApi } from './criteria-fixtures.js';

const SMALL = 'view.custom.small-docs';

const meta = {
  title: 'Criteria/Editor',
  component: Editor,
  parameters: { layout: 'padded', docs: { description: { component: 'The criteria editor: a form over the fact catalogue (fact, operator, a value of the type the operator takes), Save as next version, and the reasons of a refused save under their conditions with the floor named. Fictional data.' } } },
  args: { api: fakeCriteriaApi({ latest: { [SMALL]: 4 } }), id: SMALL, floors: FLOORS, onClose: () => undefined },
} satisfies Meta<typeof Editor>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Open: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await c.findByRole('heading', { name: 'Edit Small docs PRs' })).toBeInTheDocument();
    await expect(within(await c.findByRole('group', { name: 'Condition 1' })).getByLabelText('Operator')).toHaveValue('lte');
  },
};

export const ChangingTheFact: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const first = within(await c.findByRole('group', { name: 'Condition 1' }));
    await userEvent.selectOptions(first.getByLabelText('Fact'), 'reviewers.viewerRequested');
    await expect(first.getByLabelText('Value')).toHaveValue('yes');
  },
};

export const FactNotAvailableYet: Story = {
  play: async ({ canvasElement }) => {
    const first = within(await within(canvasElement).findByRole('group', { name: 'Condition 1' }));
    await userEvent.selectOptions(first.getByLabelText('Fact'), 'workItem.priority');
    await expect(first.getByText('Not available yet', { selector: 'span' })).toBeInTheDocument();
  },
};

export const ABlankValueWaits: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.clear(await c.findByLabelText('Number (lines)'));
    await expect(c.getByRole('button', { name: 'Save as next version' })).toHaveAttribute('aria-disabled', 'true');
  },
};

export const Saved: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    const box = await c.findByLabelText('Number (lines)');
    await userEvent.clear(box);
    await userEvent.type(box, '33');
    await userEvent.click(c.getByRole('button', { name: 'Save as next version' }));
    await expect(await c.findByText(/Saved as version 5/)).toBeInTheDocument();
  },
};

export const RefusedWithTheFloorNamed: Story = {
  args: {
    api: fakeCriteriaApi({
      latest: { [SMALL]: 4 },
      refuse: () => [
        { criterionId: SMALL, path: 'when.all[1].any[0]', message: 'a fast-path criterion may not use the ai fact "ai.highestSeverity": AI can raise attention, never lower risk', floor: 'ai-quarantine' },
        { criterionId: SMALL, path: 'label', message: 'must be a non-empty string' },
      ],
    }),
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.type(await c.findByLabelText('Description'), ' More.');
    await userEvent.click(c.getByRole('button', { name: 'Save as next version' }));
    await expect(await c.findByText(/Floor: AI findings never make a PR lower risk/)).toBeInTheDocument();
  },
};

export const TwoWindows: Story = {
  args: { api: fakeCriteriaApi({ latest: { [SMALL]: 4 } }) },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement);
    const box = await c.findByLabelText('Number (lines)');
    (args.api as unknown as ReturnType<typeof fakeCriteriaApi>).elsewhere(SMALL, SMALL_DOCS);
    await userEvent.clear(box);
    await userEvent.type(box, '20');
    await userEvent.click(c.getByRole('button', { name: 'Save as next version' }));
    await expect(await c.findByText(/Version 5 was saved in another window/)).toBeInTheDocument();
  },
};

export const LockedPlatformView: Story = {
  args: { id: 'view.github' },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await c.findByRole('heading', { name: 'View GitHub' })).toBeInTheDocument();
    await expect(c.getByRole('button', { name: 'Save as next version' })).toHaveAttribute('aria-disabled', 'true');
  },
};

export const Narrow: Story = {
  globals: { viewport: { value: 'phone', isRotated: false } },
  play: async ({ canvasElement }) => {
    const first = within(await within(canvasElement).findByRole('group', { name: 'Condition 1' }));
    await expect(first.getByLabelText('Number (lines)')).toBeVisible();
  },
};

export const Loading: Story = { args: { api: fakeCriteriaApi({ never: true }) } };

export const NotFound: Story = {
  args: { id: 'view.nope' },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('alert')).toHaveTextContent('There is no criterion view.nope');
  },
};

export const FailedToLoad: Story = {
  args: { api: fakeCriteriaApi({ failDetail: new ApiError(500, 'internal', 'The service had a problem.') }) },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('alert')).toHaveTextContent('Could not load the criterion');
  },
};

const STALE = 'urgency.stale-review';

export const AddingAConditionAndAGroup: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.click((await c.findAllByRole('button', { name: 'Add a condition' })).at(-1) as HTMLElement);
    await expect(await c.findByRole('group', { name: 'Condition 5' })).toBeInTheDocument();
    await userEvent.click(c.getAllByRole('button', { name: 'Add a group' }).at(-1) as HTMLElement);
    await userEvent.click(await within(canvasElement.ownerDocument.body).findByRole('menuitem', { name: 'Any of these' }));
    await expect(await c.findByRole('group', { name: 'Condition 6' })).toBeInTheDocument();
  },
};

export const GroupsAllAnyNotAndFiles: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await c.findByRole('list', { name: 'Group 3: not this' })).toBeInTheDocument();
    await expect(c.getByRole('list', { name: 'Group 4: every changed file where' })).toBeInTheDocument();
  },
};

export const ParametersAndAValueFromOne: Story = {
  args: { api: fakeCriteriaApi({ latest: { [STALE]: 3 } }), id: STALE },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await c.findByRole('group', { name: 'Parameter days' })).toBeInTheDocument();
    await expect(within(await c.findByRole('group', { name: 'Condition 2' })).getByLabelText('Value from')).toHaveValue('days');
  },
};

export const ParameterInUseCannotBeRemoved: Story = {
  args: { api: fakeCriteriaApi({ latest: { [STALE]: 3 } }), id: STALE },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('button', { name: 'Remove parameter days' })).toHaveAttribute('aria-disabled', 'true');
  },
};

export const ParameterRefused: Story = {
  args: { api: fakeCriteriaApi({ latest: { [STALE]: 3 }, refuse: () => [{ criterionId: STALE, path: 'params.days.default', message: 'is above max 10' }] }), id: STALE },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await userEvent.type(await c.findByLabelText('Description'), 'x');
    await userEvent.click(c.getByRole('button', { name: 'Save as next version' }));
    await expect(await within(await c.findByRole('group', { name: 'Parameter days' })).findByText('is above max 10')).toBeInTheDocument();
  },
};

export const OverrideAtARepository: Story = {
  args: { api: fakeCriteriaApi({ latest: { 'urgency.stale-review': 2 } }), id: 'urgency.stale-review', scope: { level: 'repo', key: 'gh:github.com/acme/api' } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await c.findByText('Overridden here')).toBeInTheDocument();
    await expect(c.getByLabelText('Name')).toBeDisabled();
    await expect(within(c.getByRole('group', { name: 'Parameter days' })).getByLabelText('Default')).toBeEnabled();
    await expect(c.getByRole('button', { name: 'Save override as next version' })).toBeInTheDocument();
  },
};

export const OverrideNotYetMadeHere: Story = {
  args: { api: fakeCriteriaApi({ latest: { 'urgency.stale-review': 2 } }), id: 'urgency.stale-review', scope: { level: 'repo', key: 'gh:github.com/acme/web' } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(await c.findByText('Not overridden here')).toBeInTheDocument();
    await expect(c.getByRole('button', { name: /^Reset to / })).toHaveAttribute('aria-disabled', 'true');
  },
};
