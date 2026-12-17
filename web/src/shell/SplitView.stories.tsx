import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { AppFrame } from './AppFrame.js';
import { QueueScreen } from './sample/QueueScreen.js';
import { LONG_PRS, MANY_PRS, RTL_PRS, SampleTopBar } from './sample/sample.js';
import { SplitView } from '../ui/index.js';

// Stories keep widths for the visit only (storage null) so one story never sets another's panes.
const meta = {
  title: 'Shell/SplitView',
  component: SplitView,
  parameters: {
    docs: {
      description: {
        component:
          'Wide (1280+): up to three panes with draggable dividers (arrows, Shift+arrows, Home or double-click to reset); the middle pane never goes below 360 px. Medium (768-1279): the right pane is a drawer and only the left divider shows. Narrow (below 768): one pane at a time. Switch with the viewport toolbar.',
      },
    },
  },
  decorators: [
    (Story) => (
      <AppFrame topBar={<SampleTopBar />}>
        <Story />
      </AppFrame>
    ),
  ],
  // The stories render a composed screen, not the bare component, so the args are only for the controls table.
  args: { layoutId: 'story', middle: null, middleLabel: 'Pull requests' },
} satisfies Meta<typeof SplitView>;
export default meta;
type Story = StoryObj<typeof meta>;

export const ThreePanes: Story = {
  tags: ['snapshot'],
  render: () => <QueueScreen storage={null} />,
  play: async ({ canvasElement }) => {
    const handle = within(canvasElement).getByRole('separator', { name: 'Resize Views' });
    handle.focus();
    const before = Number(handle.getAttribute('aria-valuenow'));
    await userEvent.keyboard('{ArrowRight}{ArrowRight}');
    await expect(Number(handle.getAttribute('aria-valuenow'))).toBeGreaterThan(before);
    await userEvent.keyboard('{Home}');
    await expect(Number(handle.getAttribute('aria-valuenow'))).toBe(before);
    await expect(within(canvasElement).getByRole('region', { name: 'Pull requests' }).getBoundingClientRect().width).toBeGreaterThanOrEqual(360);
  },
};

export const LeftAndMiddle: Story = { render: () => <QueueScreen storage={null} panes="left-middle" /> };

export const MiddleAndRight: Story = { render: () => <QueueScreen storage={null} panes="middle-right" /> };

export const Loading: Story = { render: () => <QueueScreen storage={null} loading /> };

export const Empty: Story = { render: () => <QueueScreen storage={null} prs={[]} /> };

export const Overflow: Story = { render: () => <QueueScreen storage={null} prs={MANY_PRS} /> };

export const LongText: Story = { render: () => <QueueScreen storage={null} prs={LONG_PRS} initialSelectedKey="long-1" /> };

export const RightToLeft: Story = {
  render: () => (
    <div dir="rtl" style={{ height: '100%' }}>
      <QueueScreen storage={null} prs={RTL_PRS} />
    </div>
  ),
};

export const Phone: Story = {
  parameters: { layoutMode: 'narrow' },
  render: () => <QueueScreen storage={null} />,
  globals: { viewport: { value: 'phone', isRotated: false } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole('separator')).toBeNull();
    await userEvent.click(canvas.getAllByRole('option')[0] as HTMLElement);
    await expect(canvas.getByRole('complementary', { name: 'Actions' })).toBeVisible();
    await expect(canvas.getByLabelText('Pull requests', { selector: 'section' })).not.toBeVisible();
  },
};

export const PhoneDetail: Story = {
  parameters: { layoutMode: 'narrow' },
  render: () => <QueueScreen storage={null} initialPane="right" initialSelectedKey="1" />,
  globals: { viewport: { value: 'phone', isRotated: false } },
};

export const TabletDrawerClosed: Story = {
  parameters: { layoutMode: 'medium' },
  render: () => <QueueScreen storage={null} />,
  globals: { viewport: { value: 'tablet', isRotated: false } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // The test is of the drawer's state (open, then closed and out of the way), not of how long the slide takes: with the
    // transition off, "closed" is `visibility: hidden` as soon as `data-open` says so. On a loaded CI runner WebKit can
    // hold a 160 ms transition well past a second, which made a wait on the slide-out flaky.
    const still = canvasElement.ownerDocument.createElement('style');
    still.textContent = '.split-right, .split-right[data-open] { transition: none !important; }';
    canvasElement.ownerDocument.head.append(still);
    await expect(canvas.getAllByRole('separator')).toHaveLength(1);
    await userEvent.click(canvas.getByRole('button', { name: 'Actions' }));
    await expect(await canvas.findByRole('complementary', { name: 'Actions' })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    const drawer = canvas.getByLabelText('Actions', { selector: 'aside' });
    await waitFor(() => expect(drawer).toHaveAttribute('data-open', 'false'));
    await expect(drawer).not.toBeVisible();
    await expect(drawer).toHaveAttribute('inert');
    still.remove();
  },
};

export const TabletDrawerOpen: Story = {
  tags: ['snapshot'],
  parameters: { layoutMode: 'medium' },
  render: () => <QueueScreen storage={null} initialDrawerOpen initialSelectedKey="1" />,
  globals: { viewport: { value: 'tablet', isRotated: false } },
};
