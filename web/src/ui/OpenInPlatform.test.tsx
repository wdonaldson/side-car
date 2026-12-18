// @vitest-environment jsdom
import './test-setup.js';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { OpenInHosts, OpenInPlatform } from './OpenInPlatform.js';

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

  it.each(['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'file:///etc/passwd', '//evil.example/x', 'github.com/contoso/billing/pull/42', '', 'https://'])(
    'renders no link for %j',
    (href) => {
      const { container } = render(<OpenInPlatform platform="github" href={href} />);
      expect(container).toBeEmptyDOMElement();
      expect(screen.queryByRole('link')).toBeNull();
    },
  );

  it('renders no link for an unsafe address in the compact form either', () => {
    const { container } = render(<OpenInPlatform platform="ado" href="javascript:alert(1)" compact />);
    expect(container).toBeEmptyDOMElement();
  });

  it('keeps an http address (a self-hosted platform or the mock) and refuses another host when one is configured', () => {
    const { unmount } = render(<OpenInPlatform platform="github" href="http://127.0.0.1:4010/contoso/billing/pull/42" />);
    expect(screen.getByRole('link', { name: 'Open in GitHub' })).toHaveAttribute('href', 'http://127.0.0.1:4010/contoso/billing/pull/42');
    unmount();
    const ok = render(<OpenInPlatform platform="github" href="https://GitHub.com/contoso/billing/pull/42" host="github.com" />);
    expect(screen.getByRole('link', { name: 'Open in GitHub' })).toBeInTheDocument();
    ok.unmount();
    const other = render(<OpenInPlatform platform="github" href="https://evil.example/contoso/billing/pull/42" host="github.com" />);
    expect(other.container).toBeEmptyDOMElement();
  });

  it('with the configured sources\' hosts around it, links only to those hosts', () => {
    const url = (host: string) => `https://${host}/contoso/billing/pull/42`;
    const ok = render(
      <OpenInHosts hosts={['github.com', 'ghe.contoso.com']}>
        <OpenInPlatform platform="github" href={url('ghe.contoso.com')} />
      </OpenInHosts>,
    );
    expect(screen.getByRole('link', { name: 'Open in GitHub' })).toBeInTheDocument();
    ok.unmount();
    const other = render(
      <OpenInHosts hosts={['github.com']}>
        <OpenInPlatform platform="github" href={url('evil.example')} />
      </OpenInHosts>,
    );
    expect(other.container).toBeEmptyDOMElement();
    other.unmount();
    // No list read yet (or none configured): the http(s) check alone applies.
    const open = render(
      <OpenInHosts hosts={undefined}>
        <OpenInPlatform platform="github" href={url('evil.example')} />
      </OpenInHosts>,
    );
    expect(screen.getByRole('link', { name: 'Open in GitHub' })).toBeInTheDocument();
    open.unmount();
    // A host prop wins over the list.
    const own = render(
      <OpenInHosts hosts={['github.com']}>
        <OpenInPlatform platform="ado" href={url('dev.azure.com')} host="dev.azure.com" />
      </OpenInHosts>,
    );
    expect(own.container).not.toBeEmptyDOMElement();
  });
});
