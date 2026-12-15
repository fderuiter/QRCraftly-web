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

// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axe } from '../../tests/utils/axe';
import { getRepositoryTreeUrl, REPOSITORY_URL } from '@/data/repository';
import { OpticalProtocolSection } from './OpticalProtocolSection';

describe('OpticalProtocolSection', () => {
  it('renders the Rust crates, client-side cryptography, and canonical repository links', () => {
    render(<OpticalProtocolSection />);

    expect(screen.getByRole('heading', { level: 2, name: 'Open-Source Protocol & Architecture' })).toBeInTheDocument();

    for (const crate of ['fountain-bcur', 'prism-fec', 'qr-decode']) {
      const crateLink = screen.getByRole('link', { name: crate });
      expect(crateLink).toHaveAttribute('href', getRepositoryTreeUrl(`crates/${crate}`));
      expect(crateLink).toHaveAttribute('target', '_blank');
      expect(crateLink).toHaveAttribute('rel', 'noopener noreferrer');
    }

    for (const primitive of ['AES-256-GCM', 'HKDF-SHA-256', 'HMAC-SHA-256']) {
      expect(screen.getByText(primitive)).toBeInTheDocument();
    }

    const expectedExternalLinks: ReadonlyArray<[string, string]> = [
      ['QRCraftly GitHub repository', REPOSITORY_URL],
      ['Rust workspace (crates/)', getRepositoryTreeUrl('crates')],
      ['Optical transfer design docs', `${REPOSITORY_URL}/blob/main/docs/optical-transfer/README.md`],
      ['Optical research notes', `${REPOSITORY_URL}/blob/main/docs/OPTICAL_RESEARCH.md`],
    ];

    for (const [name, href] of expectedExternalLinks) {
      const link = screen.getByRole('link', { name });
      expect(link).toHaveAttribute('href', href);
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    }

    const guideLink = screen.getByRole('link', { name: 'Developer integration guide' });
    expect(guideLink).toHaveAttribute('href', '/guides/developer-integration-guide#optical-transfer');
    expect(guideLink).not.toHaveAttribute('target');
  });

  it('has no axe accessibility violations', async () => {
    const { container } = render(<OpticalProtocolSection />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
