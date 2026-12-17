// @vitest-environment jsdom
import './test-setup.js';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@prdash/shared';
import { describe, expect, it } from 'vitest';
import { QueuePanel } from './QueuePanel.js';
import { fakeQueueSettingsApi } from './queue-fixtures.js';

// F02 T044 (AC-F02-1.5): Settings -> Queue, the one switch. Fictional data; the service is faked at the two routes.

const toggle = () => screen.findByRole('switch', { name: 'Show draft PRs' });

describe('Show draft PRs', () => {
  it('is off until the user turns it on', async () => {
    render(<QueuePanel api={fakeQueueSettingsApi()} />);
    expect(await toggle()).toHaveAttribute('aria-checked', 'false');
  });

  it('turns on and saves at once, and says so', async () => {
    const api = fakeQueueSettingsApi();
    render(<QueuePanel api={api} />);
    await userEvent.click(await toggle());
    expect(await screen.findByText('Draft PRs are now listed in the queue.')).toBeInTheDocument();
    expect(api.saved).toEqual([true]);
    expect(await toggle()).toHaveAttribute('aria-checked', 'true');
  });

  it('shows what is saved when it was already on', async () => {
    render(<QueuePanel api={fakeQueueSettingsApi({ showDrafts: true })} />);
    expect(await toggle()).toHaveAttribute('aria-checked', 'true');
  });

  it('keeps the switch where it was and says nothing was saved when the save fails', async () => {
    render(<QueuePanel api={fakeQueueSettingsApi({ failSave: new ApiError(500, 'internal', 'The service could not save the setting.') })} />);
    await userEvent.click(await toggle());
    expect(await screen.findByRole('alert')).toHaveTextContent('could not save');
    expect(await toggle()).toHaveAttribute('aria-checked', 'false');
  });

  it('offers to try again when the setting cannot be read', async () => {
    render(<QueuePanel api={fakeQueueSettingsApi({ failLoad: new ApiError(503, 'unavailable', 'The service is not ready.') })} />);
    expect(await screen.findByText('Could not load the queue settings')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
