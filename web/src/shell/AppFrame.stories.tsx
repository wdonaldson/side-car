import type { Meta, StoryObj } from '@storybook/react-vite';
import { AppFrame } from './AppFrame.js';
import { EmptyState } from '../ui/index.js';
import { Panel, SampleTopBar } from './sample/sample.js';

const meta = {
  title: 'Shell/AppFrame',
  component: AppFrame,
  parameters: { docs: { description: { component: 'The frame every screen sits in: a top bar slot and the main area. Follows the window width (390 / 768 / 1440 in the viewport toolbar).' } } },
} satisfies Meta<typeof AppFrame>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  tags: ['snapshot'],
  args: {
    topBar: <SampleTopBar />,
    children: (
      <Panel title="Focus">
        <p>The screen goes here.</p>
      </Panel>
    ),
  },
};

export const Empty: Story = {
  args: {
    topBar: <SampleTopBar />,
    children: <EmptyState title="Nothing to review yet" hint="Connect a source to get started." />,
  },
};

export const TopBarOverflow: Story = {
  args: {
    topBar: (
      <SampleTopBar
        extra={['Team health', 'Activity', 'Search', 'Status', 'Theme', 'Settings'].map((label) => (
          <button type="button" className="ui-btn ui-btn--bar" key={label}>
            {label}
          </button>
        ))}
      />
    ),
    children: (
      <Panel title="Long top bar">
        <p>The bar wraps instead of scrolling the page sideways.</p>
      </Panel>
    ),
  },
};

export const LongText: Story = {
  args: {
    topBar: <SampleTopBar />,
    children: (
      <Panel title="Unbroken text">
        <p>{'Thisisaverylongunbrokenstring'.repeat(12)}</p>
      </Panel>
    ),
  },
};

export const RightToLeft: Story = {
  args: {
    topBar: <SampleTopBar />,
    children: (
      <div dir="rtl">
        <Panel title="قائمة المراجعة">
          <p>هذا نص تجريبي يُعرض من اليمين إلى اليسار.</p>
        </Panel>
      </div>
    ),
  },
};
