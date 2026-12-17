import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import type { FocusReasonId } from '@prdash/shared';
import { LEFT_OUT, TILES } from './focus-fixtures.js';
import { ReasonTiles, type ReasonTilesProps } from './ReasonTiles.js';

const meta = {
  title: 'Focus/Reason tiles',
  component: ReasonTiles,
  args: { tiles: TILES, onChange: fn() },
  parameters: { layout: 'padded', docs: { description: { component: 'The five reasons above Other, with the count of Other only. A click or 1 to 5 filters; a second click or "Show all" clears. Switch the viewport toolbar to 390 for the scrollable row.' } } },
} satisfies Meta<typeof ReasonTiles>;
export default meta;
type Story = StoryObj<typeof meta>;

/** The tiles drive their own filter, as the screen does through the address. */
function Live(props: ReasonTilesProps) {
  const [active, setActive] = useState<FocusReasonId | undefined>(props.active);
  return <ReasonTiles {...props} active={active} onChange={(n) => { setActive(n); props.onChange(n); }} />;
}

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement);
    await expect(c.getAllByRole('button', { pressed: false })).toHaveLength(5);
    await expect(c.getByRole('button', { name: /Code owner/ })).toHaveTextContent('7');
    for (const b of c.getAllByRole('button')) await expect(b.getBoundingClientRect().height).toBeGreaterThanOrEqual(43.5);
  },
};

export const Filtering: Story = {
  render: (args) => <Live {...args} />,
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement);
    await userEvent.click(c.getByRole('button', { name: /Code owner/ }));
    await expect(args.onChange).toHaveBeenLastCalledWith('owner');
    await expect(c.getByRole('button', { name: /Code owner/ })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(c.getByRole('button', { name: 'Show all' }));
    await expect(args.onChange).toHaveBeenLastCalledWith(undefined);
  },
};

export const Filtered: Story = { args: { active: 'mentioned' } };

export const SecondClickClears: Story = {
  args: { active: 'owner' },
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: /Code owner/ }));
    await expect(args.onChange).toHaveBeenCalledWith(undefined);
  },
};

export const SomeNotJudged: Story = {
  args: { leftOut: LEFT_OUT },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText('2 not judged')).toBeInTheDocument();
  },
};

export const Slim: Story = { args: { slim: true } };

export const AllZero: Story = { args: { tiles: TILES.map((t) => ({ ...t, count: 0 })) } };
