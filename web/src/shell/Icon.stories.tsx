import type { Meta, StoryObj } from '@storybook/react-vite';
import { Icon, ICON_NAMES } from './Icon.js';

const meta = {
  title: 'UI/Icon',
  component: Icon,
  args: { name: 'codeowner' },
  parameters: { docs: { description: { component: 'One icon set: inline SVG in currentColor. Next to text an icon is decorative; alone it needs a label.' } } },
} satisfies Meta<typeof Icon>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Labelled: Story = { args: { label: 'Code owner' } };

/** The legend for the `?` overlay: every icon with its name. */
export const Legend: Story = {
  tags: ['snapshot'],
  render: () => (
    <ul style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(8rem, 1fr))', gap: 'var(--space-2)', margin: 0, padding: 'var(--space-3)', listStyle: 'none' }}>
      {ICON_NAMES.map((name) => (
        <li key={name} style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
          <Icon name={name} />
          <span>{name}</span>
        </li>
      ))}
    </ul>
  ),
};

export const Sizes: Story = {
  render: () => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)', padding: 'var(--space-3)' }}>
      {['0.875rem', '1rem', '1.5rem', '2.5rem'].map((size) => (
        <span key={size} style={{ fontSize: size, display: 'inline-flex' }}>
          <Icon name="ai" />
        </span>
      ))}
    </div>
  ),
};
