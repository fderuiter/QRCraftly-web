import { render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { axe } from '../../../tests/utils/axe';
import docsManifest from 'virtual:docs-manifest';
import { getRepositoryBlobUrl, getRepositoryDiscussionsUrl, REPOSITORY_URL } from '@/data/repository';
import Page from './+Page';

const SAMPLE_COMMIT = 'a4c9f1209876543210abcdef1234567890abcdef';
const AUDITOR_PATHS = [
  'scripts/bundle_ast_audit.js',
  'scripts/storage_privacy_ast_auditor.js',
  'scripts/emitted_asset_audit.js',
  'scripts/csp_hash_injector.js',
  'src/packages/core/security.ts',
] as const;

describe('Security Page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise<Response>(() => {}));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });
  it('renders a single h1 and nested sub-headings', () => {
    const { container } = render(<Page />);

    // Check main heading (h1)
    const h1s = screen.getAllByRole('heading', { level: 1 });
    expect(h1s).toHaveLength(1);
    expect(h1s[0]).toHaveTextContent(/Security & Privacy/i);
    const breadcrumbs = screen.getAllByRole('navigation', { name: 'Breadcrumb' });
    expect(breadcrumbs).toHaveLength(1);
    expect(breadcrumbs[0].compareDocumentPosition(h1s[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Site navigation and the footer come from the app shell, never from the page.
    expect(screen.queryByRole('navigation', { name: /Primary navigation/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('contentinfo')).not.toBeInTheDocument();

    // Verify sub-headings inside document sections are shifted down (depth + 1)
    // E.g., doc titles are h2. Any markdown headers that would have been h2 should now be h3, etc.
    const h2s = screen.getAllByRole('heading', { level: 2 });
    expect(h2s.length).toBeGreaterThan(0);

    // Check that we don't have multiple nested heading violations (i.e. every heading from customMarked should be h3 or lower if it is parsed, check tags in container)
    const headers = container.querySelectorAll('h1, h2, h3, h4, h5, h6');
    headers.forEach((header) => {
      // The only h1 should be the page title
      if (header.tagName === 'H1') {
        expect(header).toHaveTextContent(/Security & Privacy/i);
      }
    });
  });

  it('appends unique, document-prefixed ID attributes to heading elements and rewrites cross-file links', () => {
    const { container } = render(<Page />);

    // Check heading ID for the HIPAA section in the compliance document
    const complianceHeading = container.querySelector('#compliance-hipaa-and-other-rules');
    expect(complianceHeading).not.toBeNull();
    expect(complianceHeading?.tagName).toBe('H3');
    expect(complianceHeading?.textContent).toBe('HIPAA and other rules');

    // Check heading ID for CI/CD Security Governance in security document
    const securityHeading = container.querySelector('#security-cicd-security-governance');
    expect(securityHeading).not.toBeNull();
    expect(securityHeading?.tagName).toBe('H3');
    expect(securityHeading?.textContent).toContain('CI/CD Security Governance');

    // Check link in security section pointing to COMPLIANCE.md is rewritten to #compliance
    const complianceLink = container.querySelector('#security-doc a[href="#compliance"]');
    expect(complianceLink).not.toBeNull();
    expect(complianceLink?.textContent).toBe('COMPLIANCE.md');

    // Verify neither compiled doc emits unresolved relative links
    for (const selector of ['#security-doc', '#compliance-doc']) {
      const links = Array.from(container.querySelectorAll(`${selector} a[href]`));
      expect(links.length).toBeGreaterThan(0);
      for (const link of links) {
        const href = link.getAttribute('href') ?? '';
        expect(href).toMatch(/^(?:#|\/|https?:\/\/|mailto:)/);
      }
    }

    // Verify ADR links in SECURITY.md resolve to canonical GitHub blob URLs
    for (const adrPath of [
      'docs/adr/0057-codeql-sast-scanning.md',
      'docs/adr/0058-rust-codeql-and-blocking-rulesets.md',
      'docs/adr/0052-shared-core-package.md',
    ]) {
      expect(container.querySelector(`#security-doc a[href="${getRepositoryBlobUrl(adrPath)}"]`)).not.toBeNull();
    }
  });

  it('publishes only end-user documents, with shrinkable grid items and explicit typography (#978)', () => {
    const { container } = render(<Page />);
    expect(container.querySelector('#security')).not.toBeNull();
    expect(container.querySelector('#compliance')).not.toBeNull();
    for (const internal of ['style_guide', 'ui_catalog', 'scaling']) {
      expect(container.querySelector(`#${internal}`)).toBeNull();
    }
    expect(screen.queryByRole('heading', { name: /Design System Visual Style Guide|UI Component Registry|Capacity Planning/i })).not.toBeInTheDocument();

    const sections = container.querySelectorAll('section#security, section#compliance');
    sections.forEach((section) => {
      expect(section).toHaveClass('min-w-0');
      expect(section.className).not.toMatch(/\bprose\b/);
      const body = section.querySelector('[class*="[&_ul]:list-disc"]');
      expect(body).not.toBeNull();
      expect(body).toHaveClass('[&_pre]:overflow-x-auto');
    });
  });

  it('opens with a short summary of what happens to your data (#1056)', () => {
    const { container } = render(<Page />);
    const summary = container.querySelector('section#summary');
    expect(summary).not.toBeNull();
    // The summary is the first section of the article.
    expect(container.querySelector('article section')).toBe(summary);
    const items = within(summary as HTMLElement).getAllByRole('listitem');
    expect(items.map((item) => item.querySelector('p')?.textContent)).toEqual([
      'Generated on your device',
      'Nothing uploaded',
      'No tracking cookies or trackers',
      'Cloudflare keeps standard request logs',
    ]);
    // Heading, lead and summary stay within 150 words.
    const header = container.querySelector('article header')?.textContent ?? '';
    const words = `${header} ${summary?.textContent ?? ''}`.split(/\s+/).filter(Boolean);
    expect(words.length).toBeLessThanOrEqual(150);
  });

  it('collapses each policy document by default but keeps it in the HTML', () => {
    const { container } = render(<Page />);
    expect(docsManifest.map((doc) => doc.id).sort()).toEqual(['compliance', 'security']);
    for (const id of ['security', 'compliance']) {
      const body = container.querySelector(`#${id}-doc`);
      expect(body?.innerHTML.length).toBeGreaterThan(1000);
      expect(body?.closest('[role="region"]')).toHaveAttribute('hidden');
    }
  });

  it('lists every H2 section in the table of contents', () => {
    render(<Page />);
    const toc = screen.getAllByRole('navigation', { name: 'On this page' })[0];
    expect(within(toc).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '#summary',
      '#verify-build',
      '#self-hosting',
      '#security',
      '#compliance',
      '#report',
      '#content-section',
    ]);
  });

  it('renders a visible #self-hosting section with developer links outside collapsed accordions', () => {
    const { container } = render(<Page />);
    const selfHosting = container.querySelector('section#self-hosting') as HTMLElement;
    expect(selfHosting).not.toBeNull();
    expect(selfHosting.closest('[hidden]')).toBeNull();
    expect(within(selfHosting).getByRole('heading', { level: 2, name: /Self-hosting and developer docs/i })).toBeInTheDocument();

    const expectedLinks = [
      { name: /Self-hosting guide/i, href: getRepositoryBlobUrl('docs/public/SELF_HOSTING.md') },
      { name: /Rust and WebAssembly architecture/i, href: getRepositoryBlobUrl('docs/RUST.md') },
      { name: /Contributing guide/i, href: getRepositoryBlobUrl('CONTRIBUTING.md') },
      { name: /GitHub Discussions/i, href: getRepositoryDiscussionsUrl() },
    ];
    for (const { name, href } of expectedLinks) {
      const link = within(selfHosting).getByRole('link', { name });
      expect(link).toHaveAttribute('href', href);
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
      expect(link).toHaveClass('inline-flex', 'min-h-6');
    }

    // Verify heading levels never skip (h1 -> h2 -> h3...)
    const levels = Array.from(container.querySelectorAll('h1, h2, h3, h4, h5, h6')).map((h) => Number(h.tagName[1]));
    for (let i = 1; i < levels.length; i++) {
      expect(levels[i] - levels[i - 1]).toBeLessThanOrEqual(1);
    }
  });

  it('fetches /version.json via same-origin GET and renders live commit, release, and auditor links', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ version: '0.16.0', commit: SAMPLE_COMMIT }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );

    const { container } = render(<Page />);
    const verifySection = container.querySelector('section#verify-build');
    expect(verifySection).not.toBeNull();

    await waitFor(() => {
      expect(within(verifySection as HTMLElement).getByRole('link', { name: SAMPLE_COMMIT.slice(0, 7) })).toHaveAttribute(
        'href',
        `${REPOSITORY_URL}/commit/${SAMPLE_COMMIT}`
      );
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [requestUrl, requestInit] = fetchSpy.mock.calls[0];
    expect(requestUrl).toBe('/version.json');
    expect(requestInit?.method).toBe('GET');
    expect(requestInit?.body).toBeUndefined();

    const releaseLink = within(verifySection as HTMLElement).getByRole('link', { name: 'v0.16.0' });
    expect(releaseLink).toHaveAttribute('href', `${REPOSITORY_URL}/releases/tag/v0.16.0`);
    expect(releaseLink).toHaveAttribute('rel', 'noopener noreferrer');

    const commitLink = within(verifySection as HTMLElement).getByRole('link', { name: SAMPLE_COMMIT.slice(0, 7) });
    expect(commitLink).toHaveAttribute('rel', 'noopener noreferrer');

    const versionJsonLink = within(verifySection as HTMLElement).getByRole('link', { name: /Inspect \/version\.json/i });
    expect(versionJsonLink).toHaveAttribute('href', '/version.json');

    const checksRegion = within(verifySection as HTMLElement).getByRole('region', { name: 'Automated privacy checks' });
    expect(checksRegion).toHaveAttribute('tabindex', '0');

    for (const filePath of AUDITOR_PATHS) {
      const link = within(checksRegion).getByRole('link', { name: filePath });
      expect(link).toHaveAttribute('href', `${REPOSITORY_URL}/blob/${SAMPLE_COMMIT}/${filePath}`);
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    }
  });

  it('falls back to __APP_VERSION__ and main links with an offline notice when /version.json fails or returns an invalid SHA', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ version: '0.16.0', commit: 'not-a-valid-sha' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );

    const { container, unmount } = render(<Page />);
    const verifySection = container.querySelector('section#verify-build') as HTMLElement;

    await waitFor(() => {
      expect(within(verifySection).getByTestId('build-provenance-offline')).toBeInTheDocument();
    });

    expect(within(verifySection).getByRole('link', { name: `v${__APP_VERSION__}` })).toHaveAttribute(
      'href',
      `${REPOSITORY_URL}/releases/tag/v${__APP_VERSION__}`
    );
    expect(within(verifySection).getByRole('link', { name: 'main' })).toHaveAttribute('href', `${REPOSITORY_URL}/tree/main`);

    for (const filePath of AUDITOR_PATHS) {
      expect(within(verifySection).getByRole('link', { name: filePath })).toHaveAttribute(
        'href',
        `${REPOSITORY_URL}/blob/main/${filePath}`
      );
    }

    unmount();

    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('offline'));
    const offlineRender = render(<Page />);
    const offlineVerify = offlineRender.container.querySelector('section#verify-build') as HTMLElement;
    await waitFor(() => {
      expect(within(offlineVerify).getByTestId('build-provenance-offline')).toBeInTheDocument();
    });
    expect(within(offlineVerify).getByRole('link', { name: `v${__APP_VERSION__}` })).toBeInTheDocument();
  });

  it('offers both private email and GitHub Security Advisory options in #report', () => {
    const { container } = render(<Page />);
    const reportSection = container.querySelector('section#report') as HTMLElement;
    expect(reportSection).not.toBeNull();

    const emailLink = within(reportSection).getByRole('link', { name: /Report a vulnerability by email/i });
    expect(emailLink).toHaveAttribute('href', 'mailto:fpderuiter+qrcraftly@gmail.com');

    const advisoryLink = within(reportSection).getByRole('link', { name: /Open a GitHub security advisory/i });
    expect(advisoryLink).toHaveAttribute('href', `${REPOSITORY_URL}/security/advisories/new`);
    expect(advisoryLink).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('hyperlinks all five security source files in compiled SECURITY.md and COMPLIANCE.md docs', () => {
    const { container } = render(<Page />);
    const securityDoc = container.querySelector('#security-doc');
    const complianceDoc = container.querySelector('#compliance-doc');
    expect(securityDoc).not.toBeNull();
    expect(complianceDoc).not.toBeNull();

    for (const filePath of AUDITOR_PATHS) {
      expect(securityDoc?.querySelector(`a[href="${REPOSITORY_URL}/blob/main/${filePath}"]`)).not.toBeNull();
    }
    expect(complianceDoc?.querySelector(`a[href="${REPOSITORY_URL}/blob/main/scripts/storage_privacy_ast_auditor.js"]`)).not.toBeNull();
    expect(complianceDoc?.querySelector(`a[href="${REPOSITORY_URL}/blob/main/scripts/bundle_ast_audit.js"]`)).not.toBeNull();
  });

  it('uses brand tokens only and has no axe violations', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ version: '0.16.0', commit: SAMPLE_COMMIT }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );
    const { container } = render(<Page />);
    await waitFor(() => {
      expect(screen.getByRole('link', { name: SAMPLE_COMMIT.slice(0, 7) })).toBeInTheDocument();
    });
    expect(container.innerHTML).not.toMatch(/indigo|(?:bg|text|border)-(?:slate|teal)-\d/);
    expect(await axe(container)).toHaveNoViolations();
  });
});
