import type { Meta, StoryObj } from '@storybook/react-vite';
import { CardList } from './CardList.js';
import { EmptyState } from './states.js';
import { LONG_PRS, MANY_PRS, PrCard, RTL_PRS, SAMPLE_PRS, type SamplePr } from './sample/sample.js';

const meta = {
  title: 'Shell/CardList',
  component: CardList<SamplePr>,
  parameters: { docs: { description: { component: 'Keyboard: Tab enters the list on one card, j/k or arrows move the selection, Home/End jump, Enter or Space opens.' } } },
  args: {
    label: 'Pull requests',
    items: SAMPLE_PRS,
    getKey: (p: SamplePr) => p.id,
    renderCard: (p: SamplePr) => <PrCard pr={p} />,
  },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: '100%' }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof CardList<SamplePr>>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Selected: Story = { args: { selectedKey: '2' } };

export const Loading: Story = { args: { loading: true, loadingCount: 4 } };

export const Empty: Story = {
  args: {
    items: [],
    empty: <EmptyState title="No pull requests in Needs me" hint="Try another view, or sync now." />,
  },
};

export const Overflow: Story = {
  args: { items: MANY_PRS },
  decorators: [
    (Story) => (
      <div style={{ height: '70vh', overflow: 'auto' }}>
        <Story />
      </div>
    ),
  ],
};

export const LongText: Story = { args: { items: LONG_PRS } };

export const RightToLeft: Story = {
  args: { items: RTL_PRS },
  decorators: [
    (Story) => (
      <div dir="rtl">
        <Story />
      </div>
    ),
  ],
};

export const PageKeys: Story = {
  args: { globalKeys: true, selectedKey: '1' },
  parameters: { docs: { description: { story: 'With `globalKeys`, j and k also move the selection when focus is on the page and not on a control.' } } },
};
