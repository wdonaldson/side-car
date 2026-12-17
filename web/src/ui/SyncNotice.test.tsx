// @vitest-environment jsdom
import './test-setup.js';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SyncNotice, type SyncNoticeKind } from './SyncNotice.js';

const KINDS: SyncNoticeKind[] = ['syncing', 'failed', 'rate-limited', 'expired', 'offline', 'partial'];

describe('SyncNotice (AC-F18-3.3, AC-F18-3.8)', () => {
  it.each(KINDS)('%s says what is happening and keeps what is cached readable', (kind) => {
    const { container } = render(<SyncNotice kind={kind} source="GitHub (contoso)" cachedAgo="14 minutes ago" missing="3 repositories" retryIn="in 8 minutes" />);
    const notice = container.querySelector('.ui-notice');
    expect(notice).not.toBeNull();
    expect(notice?.textContent?.length ?? 0).toBeGreaterThan(20);
    expect(notice?.textContent).toMatch(/cached|already|stay|still/i);
  });

  it('a sync in progress is polite and has no action', () => {
    render(<SyncNotice kind="syncing" source="GitHub (contoso)" />);
    expect(screen.getByRole('status')).toHaveTextContent('Syncing GitHub (contoso)');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('a failed sync is an alert with Try again', async () => {
    const onRetry = vi.fn();
    render(<SyncNotice kind="failed" source="Azure DevOps (acme)" onRetry={onRetry} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Could not sync Azure DevOps (acme)');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('a rate limit says when syncing resumes', () => {
    render(<SyncNotice kind="rate-limited" source="GitHub (contoso)" retryIn="in 8 minutes" />);
    const note = screen.getByRole('status');
    expect(note).toHaveTextContent('GitHub (contoso) is limiting requests');
    expect(note).toHaveTextContent('in 8 minutes');
  });

  it('an expired credential is an alert that offers Reconnect, and says nothing is posted meanwhile', async () => {
    const onReconnect = vi.fn();
    render(<SyncNotice kind="expired" source="GitHub (contoso)" onReconnect={onReconnect} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Your GitHub (contoso) sign-in has expired');
    expect(screen.getByRole('alert')).toHaveTextContent('Nothing is posted');
    await userEvent.click(screen.getByRole('button', { name: 'Reconnect' }));
    expect(onReconnect).toHaveBeenCalledTimes(1);
  });

  it('offline names how old the cached list is and pauses posting', () => {
    render(<SyncNotice kind="offline" cachedAgo="14 minutes ago" />);
    const note = screen.getByRole('status');
    expect(note).toHaveTextContent('You are offline');
    expect(note).toHaveTextContent('14 minutes ago');
    expect(note).toHaveTextContent('paused');
  });

  it('partial names what is missing and offers Sync again', async () => {
    const onRetry = vi.fn();
    render(<SyncNotice kind="partial" missing="3 repositories of Azure DevOps (acme)" onRetry={onRetry} />);
    expect(screen.getByRole('status')).toHaveTextContent('3 repositories of Azure DevOps (acme)');
    await userEvent.click(screen.getByRole('button', { name: 'Sync again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('shows no button for an action nobody handles', () => {
    render(<SyncNotice kind="failed" source="GitHub (contoso)" />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
