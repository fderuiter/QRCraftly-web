/*
    QRCraftly
    Copyright (C) 2026 fderuiter

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU Affero General Public License as published
    by the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU Affero General Public License for more details.

    You should have received a copy of the GNU Affero General Public License
    along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CloudUpload, ShieldCheck } from 'lucide-react';
import { axe } from '../../../tests/utils/axe';
import { withPageContent } from '../../../tests/utils/pageContent';
import { getRepositoryTreeUrl } from '@/data/repository';
import { ScannerPageLayout } from './ScannerPageLayout';

const MOCK_PROMISES = [
  { icon: CloudUpload, title: 'Local only', text: 'Nothing uploaded to any server.' },
  { icon: ShieldCheck, title: 'Safe verification', text: 'Addresses are inspected locally.' },
] as const;

const MOCK_LINKS = [
  { href: '/test-route', label: 'Test Tool' },
  { href: '/another-route', label: 'Another Tool' },
] as const;

describe('ScannerPageLayout', () => {
  it('renders heading, description, children, promises, and related links', async () => {
    const { container } = render(
      withPageContent(
        '/qr-code-scanner',
        <ScannerPageLayout
          toolId="qr-code-scanner"
          description="Test description text for the scanner layout."
          promises={MOCK_PROMISES}
          relatedLinks={MOCK_LINKS}
        >
          <div data-testid="child-scanner">Child Scanner Component</div>
        </ScannerPageLayout>,
      ),
    );

    expect(screen.getByRole('heading', { level: 1, name: 'QR Code Scanner Online' })).toBeInTheDocument();
    expect(screen.getByText('Test description text for the scanner layout.')).toBeInTheDocument();
    expect(screen.getByTestId('child-scanner')).toBeInTheDocument();
    expect(screen.getByText('Local only')).toBeInTheDocument();
    expect(screen.getByText('Nothing uploaded to any server.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Test Tool' })).toHaveAttribute('href', '/test-route');
    expect(screen.getByRole('link', { name: 'Another Tool' })).toHaveAttribute('href', '/another-route');
    expect(await axe(container)).toHaveNoViolations();
  });

  it('allows heading override via props', () => {
    render(
      <ScannerPageLayout
        toolId="qr-code-checker"
        heading="Custom Heading Override"
        description="Custom description."
        promises={MOCK_PROMISES}
        relatedLinks={MOCK_LINKS}
      >
        <div>Content</div>
      </ScannerPageLayout>,
    );

    expect(screen.getByRole('heading', { level: 1, name: 'Custom Heading Override' })).toBeInTheDocument();
  });

  it('handles missing page content metadata safely without throwing', () => {
    // Render without withPageContent wrapper: page content context is null
    expect(() =>
      render(
        <ScannerPageLayout
          toolId="unknown-tool"
          description="Empty metadata fallback description."
          promises={MOCK_PROMISES}
          relatedLinks={MOCK_LINKS}
        >
          <div>Safe Fallback Content</div>
        </ScannerPageLayout>,
      ),
    ).not.toThrow();

    expect(screen.getByText('Empty metadata fallback description.')).toBeInTheDocument();
    expect(screen.getByText('Safe Fallback Content')).toBeInTheDocument();
  });

  it('filters out dangerous URLs from related links', () => {
    const mixedLinks = [
      { href: '/safe-route', label: 'Safe Link' },
      { href: 'javascript:alert(1)', label: 'Malicious Link' },
    ];

    render(
      <ScannerPageLayout
        toolId="qr-code-scanner"
        description="Filter test."
        promises={MOCK_PROMISES}
        relatedLinks={mixedLinks}
      >
        <div>Content</div>
      </ScannerPageLayout>,
    );

    expect(screen.getByRole('link', { name: 'Safe Link' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Malicious Link' })).not.toBeInTheDocument();
  });

  it('opens external related links in a new tab with rel="noopener noreferrer" while keeping internal links same-tab', () => {
    const externalUrl = getRepositoryTreeUrl('crates/qr-decode');
    render(
      <ScannerPageLayout
        toolId="qr-code-scanner"
        description="External link test."
        promises={MOCK_PROMISES}
        relatedLinks={[
          { href: '/security', label: 'Internal Security Link' },
          { href: externalUrl, label: 'Inspect Rust QR decoder source on GitHub' },
        ]}
      >
        <div>Content</div>
      </ScannerPageLayout>,
    );

    const internal = screen.getByRole('link', { name: 'Internal Security Link' });
    expect(internal).toHaveAttribute('href', '/security');
    expect(internal).not.toHaveAttribute('target');
    expect(internal).not.toHaveAttribute('rel');

    const external = screen.getByRole('link', { name: 'Inspect Rust QR decoder source on GitHub' });
    expect(external).toHaveAttribute('href', externalUrl);
    expect(external).toHaveAttribute('target', '_blank');
    expect(external).toHaveAttribute('rel', 'noopener noreferrer');
  });
});
