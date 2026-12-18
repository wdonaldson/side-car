import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { SampleBanner } from './SampleBanner.js';

const meta = { title: 'Shell/SampleBanner', component: SampleBanner, args: { onLeave: fn(), onConnect: fn() } } satisfies Meta<typeof SampleBanner>;
export default meta;
type Story = StoryObj<typeof meta>;

/** The label every screen carries in sample data: what it is, and the two ways out. */
export const Default: Story = {
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement);
    await expect(c.getByRole('status')).toHaveTextContent('Made-up pull requests. Nothing here is real or saved.');
    await userEvent.click(c.getByRole('button', { name: 'Leave sample data' }));
    await expect(args.onLeave).toHaveBeenCalledTimes(1);
    await userEvent.click(c.getByRole('button', { name: 'Connect a source' }));
    await expect(args.onConnect).toHaveBeenCalledTimes(1);
  },
};
