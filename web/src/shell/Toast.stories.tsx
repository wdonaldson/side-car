import type { Meta, StoryObj } from '@storybook/react-vite';
import { useEffect, useState } from 'react';
import { expect, userEvent, within } from 'storybook/test';
import { ToastProvider, useToast } from './Toast.js';

function Demo({ autoOpen = false, durationMs }: { autoOpen?: boolean; durationMs?: number }) {
  const toast = useToast();
  const [state, setState] = useState('Snoozed for a day.');
  const snooze = () => {
    setState('Snoozed for a day.');
    toast.show({ message: 'Snoozed billing-api#412 for a day', onUndo: () => setState('Snooze undone.'), ...(durationMs === undefined ? {} : { durationMs }) });
  };
  useEffect(() => {
    if (autoOpen) toast.show({ message: 'Snoozed billing-api#412 for a day', onUndo: () => setState('Snooze undone.'), ...(durationMs === undefined ? {} : { durationMs }) });
  }, [autoOpen, durationMs, toast]);
  return (
    <div style={{ padding: 'var(--space-3)' }}>
      <button type="button" className="ui-btn" onClick={snooze}>
        Snooze
      </button>
      <p>{state}</p>
    </div>
  );
}

const meta = {
  title: 'UI/Toast',
  component: ToastProvider,
  parameters: { docs: { description: { component: 'Undo for a reversible action: 6 seconds, paused on focus or hover, announced politely, Esc dismisses, one at a time.' } } },
  args: { children: null },
} satisfies Meta<typeof ToastProvider>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Showing: Story = {
  render: () => (
    <ToastProvider>
      <Demo autoOpen durationMs={600_000} />
    </ToastProvider>
  ),
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await expect(await body.findByText('Snoozed billing-api#412 for a day')).toBeVisible();
    await expect(body.getByRole('button', { name: 'Undo' })).toBeVisible();
  },
};

export const UndoRestores: Story = {
  render: () => (
    <ToastProvider>
      <Demo autoOpen durationMs={600_000} />
    </ToastProvider>
  ),
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(await body.findByRole('button', { name: 'Undo' }));
    await expect(body.getByText('Snooze undone.')).toBeVisible();
    await expect(body.queryByRole('button', { name: 'Undo' })).toBeNull();
  },
};

export const EscDismisses: Story = {
  render: () => (
    <ToastProvider>
      <Demo autoOpen durationMs={600_000} />
    </ToastProvider>
  ),
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await body.findByRole('button', { name: 'Undo' });
    await userEvent.keyboard('{Escape}');
    await expect(body.queryByRole('button', { name: 'Undo' })).toBeNull();
    await expect(body.getByText('Snoozed for a day.')).toBeVisible();
  },
};
