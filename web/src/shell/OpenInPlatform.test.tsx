// @vitest-environment jsdom
import './test-setup.js';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { OpenInPlatform } from './OpenInPlatform.js';

describe('OpenInPlatform', () => {
  it('is a link that opens the platform in a new tab and names the platform', () => {
    render(<OpenInPlatform platform="github" href="https://github.com/contoso/billing/pull/42" />);
    const link = screen.getByRole('link', { name: 'Open in GitHub' });
    expect(link).toHaveAttribute('href', 'https://github.com/contoso/billing/pull/42');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('says Azure DevOps in full for that platform', () => {
    render(<OpenInPlatform platform="ado" href="https://dev.azure.com/acme/web/_git/app/pullrequest/7" />);
    expect(screen.getByRole('link', { name: 'Open in Azure DevOps' })).toBeInTheDocument();
  });

  it('the compact form shows only the icon but keeps the full name for assistive technology', () => {
    render(<OpenInPlatform platform="ado" href="https://dev.azure.com/acme/web/_git/app/pullrequest/7" compact />);
    const link = screen.getByRole('link', { name: 'Open in Azure DevOps' });
    expect(link.textContent).toBe('');
  });
});
