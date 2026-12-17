import type { Meta, StoryObj } from '@storybook/react-vite';
import { useEffect, useState, type ReactNode } from 'react';
import { expect, userEvent, within } from 'storybook/test';
import { Sheet } from './Sheet.js';
import { EmptyState, LoadingRows } from './states.js';

function Demo({ title, children, footer, rtl = false }: { title: string; children: ReactNode; footer?: ReactNode; rtl?: boolean }) {
  const [open, setOpen] = useState(true);
  // The sheet renders in a portal on <body>, so the direction is set on the page.
  useEffect(() => {
    document.documentElement.dir = rtl ? 'rtl' : 'ltr';
    return () => {
      document.documentElement.dir = 'ltr';
    };
  }, [rtl]);
  return (
    <div style={{ padding: 'var(--space-3)' }}>
      <button type="button" className="ui-btn" onClick={() => setOpen(true)}>
        Open sheet
      </button>
      <p>Background content that the sheet covers.</p>
      <Sheet open={open} onClose={() => setOpen(false)} title={title} {...(footer === undefined ? {} : { footer })}>
        {children}
      </Sheet>
    </div>
  );
}

const meta = {
  title: 'Shell/Sheet',
  component: Sheet,
  parameters: {
    docs: {
      description: {
        component: 'Modal. A bottom sheet on phones, a side panel on tablets and desktops. Focus is trapped, Esc closes, focus returns to the opener.',
      },
    },
  },
  args: { open: true, onClose: () => undefined, title: 'Sheet', children: null },
} satisfies Meta<typeof Sheet>;
export default meta;
type Story = StoryObj<typeof meta>;

const options = ['Approve', 'Request changes', 'Assign reviewer', 'Snooze for a day', 'Open in the platform'];

export const Default: Story = {
  play: async () => {
    const dialog = await within(document.body).findByRole('dialog', { name: 'Actions' });
    for (let i = 0; i < 9; i += 1) {
      await userEvent.tab();
      await expect(dialog.contains(document.activeElement)).toBe(true);
    }
    await userEvent.keyboard('{Escape}');
    await expect(within(document.body).queryByRole('dialog')).toBeNull();
  },
  render: () => (
    <Demo title="Actions">
      <div style={{ display: 'grid', gap: 'var(--space-2)' }}>
        {options.map((o) => (
          <button type="button" className="ui-btn sample-sheet-option" key={o}>
            {o}
          </button>
        ))}
      </div>
    </Demo>
  ),
};

export const WithFooter: Story = {
  tags: ['snapshot'],
  render: () => (
    <Demo
      title="Assign reviewer"
      footer={
        <>
          <button type="button" className="ui-btn">
            Cancel
          </button>
          <button type="button" className="ui-btn ui-btn--primary">
            Assign
          </button>
        </>
      }
    >
      <p>Choose who should review this pull request.</p>
    </Demo>
  ),
};

export const Loading: Story = {
  render: () => (
    <Demo title="Reviewers">
      <LoadingRows count={3} label="Loading reviewers" />
    </Demo>
  ),
};

export const Empty: Story = {
  render: () => (
    <Demo title="Reviewers">
      <EmptyState title="No reviewers match" hint="Clear the filter to see everyone." />
    </Demo>
  ),
};

export const Overflow: Story = {
  render: () => (
    <Demo title="All reviewers">
      <div style={{ display: 'grid', gap: 'var(--space-2)' }}>
        {Array.from({ length: 40 }, (_, i) => (
          <button type="button" className="ui-btn sample-sheet-option" key={i}>
            Reviewer {i + 1}
          </button>
        ))}
      </div>
    </Demo>
  ),
};

export const LongText: Story = {
  render: () => (
    <Demo title="Re-request review from the platform team responsible for the billing reconciliation and export services">
      <p>{'Unbrokenlabelthatkeepsgoing'.repeat(14)}</p>
    </Demo>
  ),
};

export const RightToLeft: Story = {
  render: () => (
    <Demo title="الإجراءات" rtl>
      <p>هذا نص تجريبي.</p>
    </Demo>
  ),
};

export const Phone: Story = {
  ...Default,
  parameters: { layoutMode: 'narrow' },
  globals: { viewport: { value: 'phone', isRotated: false } },
};

export const Tablet: Story = {
  ...Default,
  parameters: { layoutMode: 'medium' },
  globals: { viewport: { value: 'tablet', isRotated: false } },
};
