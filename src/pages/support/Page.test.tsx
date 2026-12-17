/*
    QRCraftly
    Copyright (C) 2025 fderuiter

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
import { getRepositoryDiscussionsUrl, getRepositoryIssueUrl, REPOSITORY_URL } from '@/data/repository';
import { axe } from '../../../tests/utils/axe';
import Page from './+Page';

describe('Troubleshooting manual and support page', () => {
  it('renders the web troubleshooting manual with categorized guides and shared links', () => {
    render(<Page />);

    expect(screen.getByRole('heading', { level: 1, name: 'QRCraftly Web Troubleshooting Manual' })).toBeInTheDocument();

    expect(screen.getByRole('heading', { level: 2, name: /Camera & browser permissions/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: /QR generation & Web Worker recovery/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: /Canvas security & logo export/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: /Scannability warnings & fixes/i })).toBeInTheDocument();

    expect(screen.getByText(/Google Chrome, Brave, and Microsoft Edge/i)).toBeInTheDocument();
    expect(screen.getByText(/Apple Safari \(macOS\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Mozilla Firefox/i)).toBeInTheDocument();
    expect(screen.getByText(/SecurityError: The operation is insecure/i)).toBeInTheDocument();
    expect(screen.getByText(/Use black on white/i)).toBeInTheDocument();

    expect(screen.getByRole('link', { name: 'Security & Privacy' })).toHaveAttribute('href', '/security#compliance');

    const issuesLink = screen.getByRole('link', { name: 'GitHub Issues' });
    expect(issuesLink).toHaveAttribute('href', getRepositoryIssueUrl());
    expect(issuesLink).toHaveAttribute('target', '_blank');
    expect(issuesLink).toHaveAttribute('rel', 'noopener noreferrer');

    const discussionsLink = screen.getByRole('link', { name: 'GitHub Discussions' });
    expect(discussionsLink).toHaveAttribute('href', getRepositoryDiscussionsUrl());
    expect(discussionsLink).toHaveAttribute('target', '_blank');
    expect(discussionsLink).toHaveAttribute('rel', 'noopener noreferrer');

    const repositoryLink = screen.getByRole('link', { name: 'GitHub repository' });
    expect(repositoryLink).toHaveAttribute('href', REPOSITORY_URL);
    expect(repositoryLink).toHaveAttribute('target', '_blank');
    expect(repositoryLink).toHaveAttribute('rel', 'noopener noreferrer');

    expect(screen.getByRole('link', { name: 'fpderuiter+qrcraftly@gmail.com' })).toHaveAttribute(
      'href',
      'mailto:fpderuiter+qrcraftly@gmail.com'
    );
  });

  it('has no native app section or tabs', () => {
    render(<Page />);

    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(screen.queryByText(/iPhone, iPad|native iOS app|App Store/i)).not.toBeInTheDocument();
  });

  it('has a single h1, ordered headings and no axe violations', async () => {
    const { container } = render(<Page />);

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    const levels = Array.from(container.querySelectorAll('h1, h2, h3, h4, h5, h6')).map((h) => Number(h.tagName[1]));
    for (let i = 1; i < levels.length; i++) {
      expect(levels[i] - levels[i - 1]).toBeLessThanOrEqual(1);
    }

    expect(await axe(container)).toHaveNoViolations();
  });
});
